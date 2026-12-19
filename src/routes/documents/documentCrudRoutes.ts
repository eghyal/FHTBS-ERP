import { Router } from "express";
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

export const documentCrudRouter = Router();

// 1. Get List of Workspace Documents (P1-05 Paginated, ACL Scoped, Optional Lightweight Projection)
documentCrudRouter.get("/api/workspace-documents", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { status, authorization_role, department, search, page, limit, include_content, lightweight } = req.query;

    let sql = "SELECT * FROM workspace_documents WHERE 1=1";
    const params: any[] = [];

    if (status && status !== "ALL") {
      sql += " AND status = ?";
      params.push(status);
    }

    if (authorization_role && authorization_role !== "ALL") {
      sql += " AND (authorization_role = ? OR authorization_department = ?)";
      params.push(authorization_role, authorization_role);
    }

    if (department && department !== "ALL") {
      sql += " AND (department = ? OR authorization_department = ?)";
      params.push(department, department);
    }

    if (search && typeof search === "string" && search.trim()) {
      sql += " AND (title LIKE ? OR document_code LIKE ? OR created_by_name LIKE ?)";
      const q = `%${search.trim()}%`;
      params.push(q, q, q);
    }

    sql += " ORDER BY updated_at DESC";

    const allRows = db.prepare(sql).all(...params) as any[];

    // Filter rows by ACL (owners, target dept, approved, or FC/Admin)
    const visibleRows = allRows.filter((r) => canUserReadDocument(r, authReq));

    const pageNum = Math.max(1, parseInt(String(page || "1"), 10) || 1);
    const limitNum = Math.max(1, Math.min(200, parseInt(String(limit || "100"), 10) || 100));
    const total = visibleRows.length;
    const totalPages = Math.max(1, Math.ceil(total / limitNum));
    const pagedRows = visibleRows.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    const omitFullContent =
      lightweight === "true" || lightweight === "1" || include_content === "false" || include_content === "0";

    const docIds = pagedRows.map((r: any) => r.id);
    const linkedStampsByDocId: Record<string, any[]> = {};
    if (docIds.length > 0) {
      try {
        const placeholders = docIds.map(() => "?").join(",");
        const stampRows = db
          .prepare(
            `SELECT id, document_code, title, stamp_type, status, source_workspace_doc_id, final_pdf_asset_id, qrsig_kid, updated_at
             FROM stamped_documents
             WHERE source_workspace_doc_id IN (${placeholders})
             ORDER BY updated_at DESC`
          )
          .all(...docIds) as any[];
        for (const sr of stampRows) {
          if (sr.source_workspace_doc_id) {
            if (!linkedStampsByDocId[sr.source_workspace_doc_id]) {
              linkedStampsByDocId[sr.source_workspace_doc_id] = [];
            }
            linkedStampsByDocId[sr.source_workspace_doc_id].push({
              id: sr.id,
              document_code: sr.document_code,
              title: sr.title,
              stamp_type: sr.stamp_type,
              status: sr.status,
              final_pdf_asset_id: sr.final_pdf_asset_id,
              final_pdf_url: sr.final_pdf_asset_id ? `/api/media/${sr.final_pdf_asset_id}` : null,
              qrsig_kid: sr.qrsig_kid,
              updated_at: sr.updated_at,
            });
          }
        }
      } catch (_) {}
    }

    const formatted = pagedRows.map((r: any) => {
      let content: any[] = [];
      try {
        content = JSON.parse(r.content_json || "[]");
      } catch (_) {
        content = [];
      }
      const { content_json, legacy_content_json, ...rest } = r;
      const visibleBlocks = Array.isArray(content) ? stripMetaBlocks(content) : [];
      return {
        ...rest,
        block_count: visibleBlocks.length,
        content: omitFullContent ? undefined : content,
        linked_stamps: linkedStampsByDocId[r.id] || [],
      };
    });

    res.json({
      success: true,
      data: formatted,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
      },
    });
  } catch (err: any) {
    console.error("Error fetching workspace documents:", err);
    res.status(500).json({ error: "Failed to fetch workspace documents: " + err.message });
  }
});

// 2. Get Pending Approvals (P1-01 Consistent FINANCE & Department Routing)
documentCrudRouter.get("/api/workspace-documents/pending-approvals", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const roleParam = (req.query.role as string) || authReq.userRole || authReq.user?.role || "";
    const deptParam = (req.query.department as string) || "";

    const rows = db
      .prepare("SELECT * FROM workspace_documents WHERE status = 'PENDING_APPROVAL' ORDER BY created_at DESC")
      .all() as any[];

    const filtered = rows.filter((r) => {
      if (roleParam && roleParam !== "ALL") {
        if (isExecutiveOrFc(roleParam)) return true;
        return (
          canUserApproveDepartment(roleParam, r.authorization_department) ||
          canUserApproveDepartment(roleParam, r.authorization_role) ||
          canUserApproveDepartment(roleParam, r.department)
        );
      }
      if (deptParam && deptParam !== "ALL") {
        return (
          normalizeDepartmentToRole(r.authorization_department) === normalizeDepartmentToRole(deptParam) ||
          normalizeDepartmentToRole(r.authorization_role) === normalizeDepartmentToRole(deptParam)
        );
      }
      return true;
    });

    const formatted = filtered.map((r: any) => {
      let content: any[] = [];
      try {
        content = JSON.parse(r.content_json || "[]");
      } catch (_) {
        content = [];
      }
      return {
        ...r,
        block_count: stripMetaBlocks(content).length,
        content,
      };
    });

    res.json({ success: true, data: formatted });
  } catch (err: any) {
    console.error("Error fetching pending workspace approvals:", err);
    res.status(500).json({ error: "Failed to fetch pending approvals: " + err.message });
  }
});

// 2b. Live ERP Mail Merge Data Sources (Read-only projection from SQLite/PG tables)
documentCrudRouter.get("/api/workspace-documents/mail-merge-sources", (req, res) => {
  try {
    const sourceType = String(req.query.type || "ALL").toUpperCase();
    const qRaw = String(req.query.q || "").trim();
    const qLike = `%${qRaw}%`;
    const limit = Math.max(5, Math.min(40, Number(req.query.limit) || 20));
    const records: any[] = [];

    if (sourceType === "ALL" || sourceType === "CUSTOMER") {
      try {
        const rows = db
          .prepare(
            `SELECT id, code, name, contact_person, email, phone, address, npwp, customer_type
             FROM customers
             WHERE archived_at IS NULL AND (? = '' OR name LIKE ? OR code LIKE ? OR contact_person LIKE ?)
             ORDER BY name ASC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `cust:${r.id}`,
            sourceType: "CUSTOMER",
            code: r.code || r.id,
            label: r.name,
            subtitle: [r.code, r.contact_person, r.phone].filter(Boolean).join(" · "),
            fields: {
              "customer.code": r.code || "",
              "customer.name": r.name || "",
              "customer.contact": r.contact_person || "",
              "customer.email": r.email || "",
              "customer.phone": r.phone || "",
              "customer.address": r.address || "",
              "customer.npwp": r.npwp || "",
              "customer.type": r.customer_type || "B2B",
            },
          });
        }
      } catch (_) {}
    }

    if (sourceType === "ALL" || sourceType === "VENDOR") {
      try {
        const rows = db
          .prepare(
            `SELECT id, code, name, contact_person, email, phone, address, npwp, payment_terms
             FROM suppliers
             WHERE (? = '' OR name LIKE ? OR COALESCE(code,'') LIKE ? OR COALESCE(contact_person,'') LIKE ?)
             ORDER BY name ASC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `sup:${r.id}`,
            sourceType: "VENDOR",
            code: r.code || r.id,
            label: r.name,
            subtitle: [r.code, r.contact_person, r.payment_terms].filter(Boolean).join(" · "),
            fields: {
              "vendor.code": r.code || "",
              "vendor.name": r.name || "",
              "vendor.contact": r.contact_person || "",
              "vendor.email": r.email || "",
              "vendor.phone": r.phone || "",
              "vendor.address": r.address || "",
              "vendor.npwp": r.npwp || "",
              "vendor.payment_terms": r.payment_terms || "",
            },
          });
        }
      } catch (_) {}
    }

    if (sourceType === "ALL" || sourceType === "EMPLOYEE") {
      try {
        const rows = db
          .prepare(
            `SELECT id, username, name, role, level, COALESCE(nik_ktp, '') AS nik_ktp
             FROM users
             WHERE is_approved = 1 AND (? = '' OR name LIKE ? OR username LIKE ? OR role LIKE ?)
             ORDER BY name ASC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `emp:${r.id}`,
            sourceType: "EMPLOYEE",
            code: r.username,
            label: r.name,
            subtitle: [r.role, r.level, r.username].filter(Boolean).join(" · "),
            fields: {
              "employee.name": r.name || "",
              "employee.username": r.username || "",
              "employee.role": r.role || "",
              "employee.level": r.level || "",
              "employee.nik": r.nik_ktp || "",
            },
          });
        }
      } catch (_) {}
    }

    if (sourceType === "ALL" || sourceType === "PROJECT") {
      try {
        const rows = db
          .prepare(
            `SELECT id, name, spk_number, customer, due_date, status, urgency
             FROM projects
             WHERE deleted_at IS NULL
               AND archived_at IS NULL
               AND COALESCE(status, '') != 'CANCELLED'
               AND (? = '' OR name LIKE ? OR COALESCE(spk_number,'') LIKE ? OR COALESCE(customer,'') LIKE ?)
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `prj:${r.id}`,
            sourceType: "PROJECT",
            code: r.spk_number || r.id,
            label: r.name,
            subtitle: [r.spk_number, r.customer, r.status].filter(Boolean).join(" · "),
            fields: {
              "project.name": r.name || "",
              "project.spk_number": r.spk_number || "",
              "project.customer": r.customer || "",
              "project.due_date": r.due_date || "",
              "project.status": r.status || "",
            },
          });
        }
      } catch (_) {}
    }

    if (sourceType === "ALL" || sourceType === "QUOTATION") {
      try {
        const rows = db
          .prepare(
            `SELECT q.id, q.quotation_number, q.title, q.grand_total, q.payment_terms, q.status, c.name AS customer_name
             FROM quotations q
             LEFT JOIN customers c ON c.id = q.customer_id
             WHERE q.archived_at IS NULL AND (? = '' OR q.quotation_number LIKE ? OR q.title LIKE ? OR COALESCE(c.name,'') LIKE ?)
             ORDER BY q.created_at DESC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `qtn:${r.id}`,
            sourceType: "QUOTATION",
            code: r.quotation_number,
            label: `${r.quotation_number} — ${r.title}`,
            subtitle: [r.customer_name, r.status, `IDR ${Number(r.grand_total || 0).toLocaleString("id-ID")}`]
              .filter(Boolean)
              .join(" · "),
            fields: {
              "quotation.number": r.quotation_number || "",
              "quotation.title": r.title || "",
              "quotation.customer": r.customer_name || "",
              "quotation.grand_total": `IDR ${Number(r.grand_total || 0).toLocaleString("id-ID")}`,
              "quotation.payment_terms": r.payment_terms || "",
            },
          });
        }
      } catch (_) {}
    }

    if (sourceType === "ALL" || sourceType === "PO") {
      try {
        const rows = db
          .prepare(
            `SELECT id, po_number, supplier_name, expected_date, grand_total, payment_terms, status
             FROM purchase_orders
             WHERE archived = 0 AND (? = '' OR po_number LIKE ? OR supplier_name LIKE ?)
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(qRaw, qLike, qLike, limit) as any[];
        for (const r of rows) {
          records.push({
            id: `po:${r.id}`,
            sourceType: "PO",
            code: r.po_number,
            label: `${r.po_number} — ${r.supplier_name}`,
            subtitle: [r.status, r.expected_date, `IDR ${Number(r.grand_total || 0).toLocaleString("id-ID")}`]
              .filter(Boolean)
              .join(" · "),
            fields: {
              "po.number": r.po_number || "",
              "po.supplier": r.supplier_name || "",
              "po.expected_date": r.expected_date || "",
              "po.grand_total": `IDR ${Number(r.grand_total || 0).toLocaleString("id-ID")}`,
              "po.payment_terms": r.payment_terms || "",
            },
          });
        }
      } catch (_) {}
    }

    res.json({ success: true, data: records });
  } catch (err: any) {
    console.error("Error fetching mail merge sources:", err);
    res.status(500).json({ error: "Failed to fetch mail merge sources: " + err.message });
  }
});

// 3. Get Single Workspace Document (with ACL check, versions, and audit events)
documentCrudRouter.get("/api/workspace-documents/:id", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const doc: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!doc) {
      return res.status(404).json({ error: "Document not found" });
    }

    if (!canUserReadDocument(doc, authReq)) {
      return res.status(403).json({
        error: "Forbidden: You do not have permission to view this document.",
      });
    }

    let content: any[] = [];
    try {
      content = JSON.parse(doc.content_json || "[]");
    } catch (_) {
      content = [];
    }

    const versions = db
      .prepare(
        "SELECT id, document_id, version, file_path, file_hash, file_size, content_json, created_by_user_id, created_by_username, change_summary, created_at FROM workspace_document_versions WHERE document_id = ? ORDER BY version DESC"
      )
      .all(id);

    const events = db
      .prepare("SELECT * FROM workspace_document_events WHERE document_id = ? ORDER BY created_at DESC")
      .all(id);

    const activeLock = getActiveLock(id);

    let linkedStamps: any[] = [];
    try {
      const stampRows = db
        .prepare(
          `SELECT id, document_code, title, stamp_type, status, source_workspace_doc_id, final_pdf_asset_id, qrsig_kid, updated_at
           FROM stamped_documents
           WHERE source_workspace_doc_id = ?
           ORDER BY updated_at DESC`
        )
        .all(id) as any[];
      linkedStamps = stampRows.map((sr) => ({
        id: sr.id,
        document_code: sr.document_code,
        title: sr.title,
        stamp_type: sr.stamp_type,
        status: sr.status,
        final_pdf_asset_id: sr.final_pdf_asset_id,
        final_pdf_url: sr.final_pdf_asset_id ? `/api/media/${sr.final_pdf_asset_id}` : null,
        qrsig_kid: sr.qrsig_kid,
        updated_at: sr.updated_at,
      }));
    } catch (_) {}

    res.json({
      success: true,
      data: {
        ...doc,
        content,
        versions,
        events,
        active_lock: activeLock,
        linked_stamps: linkedStamps,
      },
    });
  } catch (err: any) {
    console.error("Error fetching workspace document details:", err);
    res.status(500).json({ error: "Failed to fetch document details: " + err.message });
  }
});

// 4. Create New Workspace Document (P0-03, P0-04, P0-05, P0-06, P1-06, P1-07)
documentCrudRouter.post("/api/workspace-documents", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;

    // P0-06 Pre-validate content if string/array before or during Zod parse
    if (req.body && req.body.content !== undefined) {
      const contentCheck = parseAndValidateBlocks(req.body.content);
      if (!contentCheck.ok) {
        return res.status(400).json({
          error: contentCheck.error,
          fieldErrors: { content: [contentCheck.error] },
        });
      }
    }

    const validation = workspaceDocPayloadSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        error:
          "Validation failed: " +
          validation.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        fieldErrors: validation.error.flatten().fieldErrors,
      });
    }

    const {
      title,
      document_type,
      department,
      content,
      content_format,
      layout_preset,
      custom_width_mm,
      custom_height_mm,
      authorization_role,
      authorization_department,
      authorization_user_name,
      submitForApproval,
      idempotency_key,
    } = validation.data;

    const blockCheck = parseAndValidateBlocks(content);
    if (!blockCheck.ok) {
      return res.status(400).json({
        error: blockCheck.error,
        fieldErrors: { content: [blockCheck.error] },
      });
    }
    let parsedContent = blockCheck.blocks;

    // Automatic routing follows inserted signature blocks; if no signature block exists in content, automatically route to HR
    const autoRoute = extractRoutingFromContent(parsedContent);
    const explicitRoute = resolveRoleAndDept(authorization_department, authorization_role);
    const finalAuthDept = autoRoute
      ? autoRoute.department
      : explicitRoute?.department || "HR";
    const finalAuthRole = autoRoute
      ? autoRoute.role
      : explicitRoute?.role || "HR_MANAGER";

    if (autoRoute) {
      parsedContent = synchronizeSignatureBlocksRouting(parsedContent, finalAuthDept, finalAuthRole);
    }

    const docId = "WSD-" + Date.now() + "-" + Math.random().toString(36).substring(2, 6);
    const docCode = generateNextDocumentCode();
    const nowIso = new Date().toISOString();
    const safeCustomWidthMm = Number(custom_width_mm) || 210;
    const safeCustomHeightMm = Number(custom_height_mm) || 297;

    // P0-03: Verified identity strictly from JWT session
    const createdByUserId = authReq.userId || authReq.user?.id || "system";
    const createdByUsername = authReq.username || authReq.user?.username || "system";
    const createdByName = authReq.user?.name || createdByUsername;
    const createdByRole = authReq.userRole || authReq.user?.role || "STAFF";

    const initialStatus = submitForApproval ? "PENDING_APPROVAL" : "DRAFT";
    const contentJson = JSON.stringify(parsedContent);

    // Build canonical v1 .docx binary & SHA-256 hash
    const docxArtifact = generateDocxBinaryBuffer({
      id: docId,
      document_code: docCode,
      title: title.trim(),
      document_type,
      department,
      layout_preset,
      custom_width_mm: safeCustomWidthMm,
      custom_height_mm: safeCustomHeightMm,
      status: initialStatus,
      blocks: parsedContent,
    });
    const docxPath = saveDocxArtifactToDisk(docId, 1, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workspace_documents (
          id, document_code, title, document_type, created_by_user_id, created_by_username, created_by_name,
          department, content_format, current_version, content_json, docx_file_path, file_hash,
          layout_preset, custom_width_mm, custom_height_mm, authorization_role, authorization_department,
          authorization_user_name, status, idempotency_key, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        docId,
        docCode,
        title.trim(),
        document_type,
        createdByUserId,
        createdByUsername,
        createdByName,
        department,
        content_format || "DOCX",
        contentJson,
        docxPath,
        docxArtifact.sha256,
        layout_preset,
        safeCustomWidthMm,
        safeCustomHeightMm,
        finalAuthRole,
        finalAuthDept,
        authorization_user_name,
        initialStatus,
        idempotency_key || null,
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
        "Initial document version v1",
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
        note: `Created document ${docCode}`,
        createdAt: nowIso,
      });

      if (submitForApproval) {
        recordDocumentEvent({
          documentId: docId,
          actorUserId: createdByUserId,
          actorUsername: createdByUsername,
          actorRole: createdByRole,
          eventType: "SUBMITTED",
          fromStatus: "DRAFT",
          toStatus: "PENDING_APPROVAL",
          note: `Submitted on creation to ${finalAuthDept} (${finalAuthRole})`,
          createdAt: nowIso,
        });
      }

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        docId,
        "CREATE",
        {
          id: docId,
          document_code: docCode,
          title: title.trim(),
          authorization_role: finalAuthRole,
          authorization_department: finalAuthDept,
          status: initialStatus,
          current_version: 1,
          file_hash: docxArtifact.sha256,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${docCode} created successfully.`,
      data: {
        id: docId,
        document_code: docCode,
        title: title.trim(),
        document_type,
        created_by_user_id: createdByUserId,
        created_by_username: createdByUsername,
        created_by_name: createdByName,
        department,
        content_format: content_format || "DOCX",
        current_version: 1,
        content: parsedContent,
        block_count: stripMetaBlocks(parsedContent).length,
        file_hash: docxArtifact.sha256,
        layout_preset,
        custom_width_mm: safeCustomWidthMm,
        custom_height_mm: safeCustomHeightMm,
        authorization_role: finalAuthRole,
        authorization_department: finalAuthDept,
        authorization_user_name,
        status: initialStatus,
        created_at: nowIso,
        updated_at: nowIso,
      },
    });
  } catch (err: any) {
    console.error("Error creating workspace document:", err);
    res.status(500).json({ error: "Failed to create document: " + err.message });
  }
});

// 5. Update Workspace Document (P0-01, P0-06, P0-07, P0-08, P0-09, P1-06)
documentCrudRouter.put("/api/workspace-documents/:id", (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { id } = req.params;
    const existing: any = db.prepare("SELECT * FROM workspace_documents WHERE id = ?").get(id);

    if (!existing) {
      return res.status(404).json({ error: "Document not found" });
    }

    // P0-07 Immutability Guard: APPROVED and ARCHIVED documents are permanently locked
    if (existing.status === "APPROVED" || existing.status === "ARCHIVED") {
      return res.status(403).json({
        error: `Forbidden: ${existing.status} documents are legally locked and immutable. Please clone or create a revision to make changes.`,
      });
    }

    // P0-01 Security Guard: Disallow status changes via general PUT endpoint
    if (req.body.status !== undefined && req.body.status !== existing.status) {
      return res.status(400).json({
        error: "Status cannot be changed via general update. Use workflow endpoints (/submit, /approve, /revise).",
      });
    }

    // P0-01 State Machine Guard: General edits allowed in DRAFT, REVISION_REQUIRED, or PENDING_STAMP
    if (
      existing.status !== "DRAFT" &&
      existing.status !== "REVISION_REQUIRED" &&
      existing.status !== "PENDING_STAMP"
    ) {
      return res.status(403).json({
        error: `Cannot edit document while in '${existing.status}' status. Cancel submission first or await approver review.`,
      });
    }

    // Strict Ownership Guard: Only the creator of this document can edit/continue it
    if (!canUserMutateDraft(existing, authReq)) {
      return res.status(403).json({
        error: "Forbidden: Anda tidak memiliki akses untuk mengedit atau melanjutkan dokumen milik pengguna lain.",
      });
    }

    const currentUsername = authReq.username || authReq.user?.username || "system";
    const currentUserId = authReq.userId || authReq.user?.id || "system";
    const currentUserRole = authReq.userRole || authReq.user?.role || "STAFF";

    // P0-08 Active Lock Guard
    const activeLock = getActiveLock(id);
    if (
      activeLock &&
      activeLock.locked_by_username !== currentUsername &&
      !isExecutiveOrFc(currentUserRole, authReq.userLevel)
    ) {
      return res.status(423).json({
        error: `Document is currently locked for editing by '${activeLock.locked_by_username}' until ${activeLock.expires_at}.`,
        code: "LOCKED_BY_OTHER_USER",
        locked_by: activeLock.locked_by_username,
        expires_at: activeLock.expires_at,
      });
    }

    // P0-08 Optimistic Concurrency Control (expected_version)
    if (
      req.body.expected_version !== undefined &&
      Number(req.body.expected_version) !== Number(existing.current_version || 1)
    ) {
      return res.status(409).json({
        error: `Version conflict: expected version ${req.body.expected_version}, but server is at version ${existing.current_version || 1}.`,
        code: "VERSION_CONFLICT",
        current_version: existing.current_version || 1,
      });
    }

    if (req.body.content !== undefined) {
      const blockCheck = parseAndValidateBlocks(req.body.content);
      if (!blockCheck.ok) {
        return res.status(400).json({
          error: blockCheck.error,
          fieldErrors: { content: [blockCheck.error] },
        });
      }
    }

    const validation = workspaceDocUpdateSchema.safeParse(req.body);
    if (!validation.success) {
      return res.status(400).json({
        error:
          "Validation failed: " +
          validation.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        fieldErrors: validation.error.flatten().fieldErrors,
      });
    }

    const {
      title,
      document_type,
      department,
      content,
      content_format,
      layout_preset,
      custom_width_mm,
      custom_height_mm,
      authorization_role,
      authorization_department,
      authorization_user_name,
      change_summary,
      autosave,
    } = validation.data;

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
    } else if (explicitRoute) {
      parsedBlocks = synchronizeSignatureBlocksRouting(parsedBlocks, finalAuthDept, finalAuthRole);
      contentJson = JSON.stringify(parsedBlocks);
    }

    const nextTitle = title?.trim() || existing.title;
    const nextLayout = (layout_preset || existing.layout_preset || "A4_PORTRAIT") as any;
    const nextCustomWidthMm = Number(custom_width_mm ?? existing.custom_width_mm) || 210;
    const nextCustomHeightMm = Number(custom_height_mm ?? existing.custom_height_mm) || 297;

    // Lightweight debounced autosave: persist draft state + refresh lock expiry without spamming revision snapshots
    if (autosave) {
      const lockExpIso = new Date(Date.now() + 120000).toISOString();
      const runAutosaveTx = db.transaction(() => {
        db.prepare(`
          UPDATE workspace_documents SET
            title = COALESCE(?, title),
            document_type = COALESCE(?, document_type),
            department = COALESCE(?, department),
            content_format = COALESCE(?, content_format),
            content_json = ?,
            layout_preset = COALESCE(?, layout_preset),
            custom_width_mm = ?,
            custom_height_mm = ?,
            authorization_role = COALESCE(?, authorization_role),
            authorization_department = COALESCE(?, authorization_department),
            authorization_user_name = COALESCE(?, authorization_user_name),
            updated_at = ?
          WHERE id = ?
        `).run(
          title?.trim() || null,
          document_type || null,
          department || null,
          content_format || null,
          contentJson,
          layout_preset || null,
          nextCustomWidthMm,
          nextCustomHeightMm,
          finalAuthRole || null,
          finalAuthDept || null,
          authorization_user_name ?? null,
          nowIso,
          id
        );

        db.prepare(`
          UPDATE workspace_document_locks
          SET expires_at = ?
          WHERE document_id = ? AND locked_by_username = ?
        `).run(lockExpIso, id, currentUsername);

        db.prepare(`
          UPDATE workspace_documents
          SET lock_expires_at = ?
          WHERE id = ? AND locked_by_username = ?
        `).run(lockExpIso, id, currentUsername);
      });
      runAutosaveTx();

      return res.json({
        success: true,
        autosaved: true,
        message: `Draft autosaved (v${Number(existing.current_version || 1)}).`,
        data: {
          id,
          document_code: existing.document_code,
          title: nextTitle,
          current_version: Number(existing.current_version || 1),
          updated_at: nowIso,
          lock_expires_at: lockExpIso,
        },
      });
    }

    const nextVersion = Number(existing.current_version || 1) + 1;

    const docxArtifact = generateDocxBinaryBuffer({
      id,
      document_code: existing.document_code,
      title: nextTitle,
      document_type: document_type || existing.document_type,
      department: department || existing.department,
      layout_preset: nextLayout,
      custom_width_mm: nextCustomWidthMm,
      custom_height_mm: nextCustomHeightMm,
      status: existing.status,
      blocks: parsedBlocks,
    });
    const docxPath = saveDocxArtifactToDisk(id, nextVersion, docxArtifact.buffer);

    const runTx = db.transaction(() => {
      db.prepare(`
        UPDATE workspace_documents SET
          title = COALESCE(?, title),
          document_type = COALESCE(?, document_type),
          department = COALESCE(?, department),
          content_format = COALESCE(?, content_format),
          current_version = ?,
          content_json = ?,
          docx_file_path = ?,
          file_hash = ?,
          layout_preset = COALESCE(?, layout_preset),
          custom_width_mm = ?,
          custom_height_mm = ?,
          authorization_role = COALESCE(?, authorization_role),
          authorization_department = COALESCE(?, authorization_department),
          authorization_user_name = COALESCE(?, authorization_user_name),
          updated_at = ?
        WHERE id = ?
      `).run(
        title?.trim() || null,
        document_type || null,
        department || null,
        content_format || null,
        nextVersion,
        contentJson,
        docxPath,
        docxArtifact.sha256,
        layout_preset || null,
        nextCustomWidthMm,
        nextCustomHeightMm,
        finalAuthRole || null,
        finalAuthDept || null,
        authorization_user_name ?? null,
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
        change_summary || `Updated document to v${nextVersion}`,
        nowIso
      );

      recordDocumentEvent({
        documentId: id,
        actorUserId: currentUserId,
        actorUsername: currentUsername,
        actorRole: currentUserRole,
        eventType: "UPDATED",
        fromStatus: existing.status,
        toStatus: existing.status,
        note: change_summary || `Saved revision v${nextVersion}`,
        createdAt: nowIso,
      });

      outboxService.enqueue(
        db,
        "WORKSPACE_DOCUMENTS",
        id,
        "UPDATE",
        {
          id,
          title: nextTitle,
          current_version: nextVersion,
          file_hash: docxArtifact.sha256,
          authorization_role: finalAuthRole,
          authorization_department: finalAuthDept,
          status: existing.status,
        }
      );
    });

    runTx();

    res.json({
      success: true,
      message: `Document ${existing.document_code} updated (v${nextVersion}).`,
      data: {
        id,
        document_code: existing.document_code,
        title: nextTitle,
        document_type: document_type || existing.document_type,
        created_by_user_id: existing.created_by_user_id,
        created_by_username: existing.created_by_username,
        created_by_name: existing.created_by_name,
        department: department || existing.department,
        content_format: content_format || existing.content_format || "DOCX",
        current_version: nextVersion,
        content: parsedBlocks,
        block_count: parsedBlocks.length,
        file_hash: docxArtifact.sha256,
        layout_preset: nextLayout,
        authorization_role: finalAuthRole,
        authorization_department: finalAuthDept,
        authorization_user_name: authorization_user_name ?? existing.authorization_user_name,
        status: existing.status,
        created_at: existing.created_at,
        updated_at: nowIso,
      },
    });
  } catch (err: any) {
    console.error("Error updating workspace document:", err);
    res.status(500).json({ error: "Failed to update document: " + err.message });
  }
});
