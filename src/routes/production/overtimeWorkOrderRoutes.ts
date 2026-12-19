import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { emitProductionUpdate, invalidatePlanningCache } from "./productionRouteHelpers.ts";
import {
  createOvertimeOrder,
  issueOvertimeOrder,
  reviseOvertimeOrder,
  commitOvertimeOrder,
  cancelOvertimeOrder,
  markOwoAssignmentRead,
  submitWorkerOvertimeConsent,
  verifyOvertimeExecution,
  getOvertimeOrderDetail,
  getProjectOvertimeCapacitySummary,
  getWorkerOvertimeInbox,
  OwoServiceError,
} from "../../services/production/overtimeWorkOrderService.ts";

export const overtimeWorkOrderRouter = Router();

function handleOwoError(res: any, err: any) {
  if (err instanceof OwoServiceError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
  }
  console.error("[OWO Route Error]", err);
  return res.status(500).json({ error: err?.message || "Internal OWO error" });
}

// Get 3-layer capacity summary + OWO list for a project
overtimeWorkOrderRouter.get(
  "/api/production/projects/:projectId/overtime-orders",
  (req, res) => {
    try {
      const summary = getProjectOvertimeCapacitySummary(db, req.params.projectId);
      res.json({ ok: true, ...summary });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Get single OWO detail
overtimeWorkOrderRouter.get("/api/production/overtime-orders/:orderId", (req, res) => {
  try {
    const detail = getOvertimeOrderDetail(db, req.params.orderId);
    if (!detail) return res.status(404).json({ error: "Overtime Work Order not found" });
    res.json({ ok: true, order: detail });
  } catch (err) {
    handleOwoError(res, err);
  }
});

// Create DRAFT or immediately ISSUED Overtime Work Order
overtimeWorkOrderRouter.post(
  "/api/production/overtime-orders",
  requireRole(["PPIC", "PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const order = createOvertimeOrder(db, req.body, actor);
      invalidatePlanningCache();
      emitProductionUpdate("OWO_CREATED", { order_id: order.id, project_id: order.project_id });
      logAudit(actor, "OWO_CREATE", "OVERTIME_ORDER", order.id, `Created ${order.owo_number} (${order.order_type})`);
      res.status(201).json({ ok: true, order });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Issue a DRAFT OWO to assigned workers' HRIS inbox
overtimeWorkOrderRouter.post(
  "/api/production/overtime-orders/:orderId/issue",
  requireRole(["PPIC", "PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const order = issueOvertimeOrder(db, req.params.orderId, actor);
      invalidatePlanningCache();
      emitProductionUpdate("OWO_ISSUED", { order_id: order.id, project_id: order.project_id });
      logAudit(actor, "OWO_ISSUE", "OVERTIME_ORDER", order.id, `Issued ${order.owo_number} Rev ${order.revision}`);
      res.json({ ok: true, order });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Create Rev + 1 superseding old OWO and invalidating prior consents
overtimeWorkOrderRouter.post(
  "/api/production/overtime-orders/:orderId/revise",
  requireRole(["PPIC", "PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const order = reviseOvertimeOrder(db, req.params.orderId, req.body, actor);
      invalidatePlanningCache();
      emitProductionUpdate("OWO_REVISED", { order_id: order.id, project_id: order.project_id });
      logAudit(actor, "OWO_REVISE", "OVERTIME_ORDER", order.id, `Revised ${order.owo_number} to Rev ${order.revision}`);
      res.json({ ok: true, order });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Commit OWO to COMMITTED_OT layer & seed overtime_executions (requires all mandatory worker consents)
overtimeWorkOrderRouter.post(
  "/api/production/overtime-orders/:orderId/commit",
  requireRole(["PPIC", "PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const order = commitOvertimeOrder(db, req.params.orderId, actor);
      invalidatePlanningCache();
      emitProductionUpdate("OWO_COMMITTED", { order_id: order.id, project_id: order.project_id });
      logAudit(actor, "OWO_COMMIT", "OVERTIME_ORDER", order.id, `Committed ${order.owo_number} Rev ${order.revision}`);
      res.json({ ok: true, order });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Cancel OWO
overtimeWorkOrderRouter.post(
  "/api/production/overtime-orders/:orderId/cancel",
  requireRole(["PPIC", "PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const order = cancelOvertimeOrder(db, req.params.orderId, req.body?.reason || "Cancelled", actor);
      invalidatePlanningCache();
      emitProductionUpdate("OWO_CANCELLED", { order_id: order.id, project_id: order.project_id });
      logAudit(actor, "OWO_CANCEL", "OVERTIME_ORDER", order.id, `Cancelled ${order.owo_number}`);
      res.json({ ok: true, order });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// Verify actual overtime execution vs confirmed plan
overtimeWorkOrderRouter.post(
  "/api/production/overtime-executions/:executionId/verify",
  requireRole(["PRODUCTION", "HR", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
  (req, res) => {
    try {
      const actor = getActor(req);
      const execution = verifyOvertimeExecution(db, req.params.executionId, req.body, actor);
      logAudit(actor, "OWO_EXEC_VERIFY", "OVERTIME_EXECUTION", execution.id, `Status: ${execution.status}`);
      res.json({ ok: true, execution });
    } catch (err) {
      handleOwoError(res, err);
    }
  },
);

// HRIS Worker Self-Service Inbox for Overtime Work Orders
overtimeWorkOrderRouter.get("/api/hr/overtime-orders/my-inbox", (req, res) => {
  try {
    const actor = getActor(req);
    const targetUsername = String(req.query.username || actor || "").trim();
    if (!targetUsername) {
      return res.status(401).json({ error: "Authenticated employee username required" });
    }
    const items = getWorkerOvertimeInbox(db, targetUsername);
    res.json({ ok: true, items });
  } catch (err) {
    handleOwoError(res, err);
  }
});

// Mark assignment READ (strictly updates delivery_status='READ', never consents)
overtimeWorkOrderRouter.post("/api/hr/overtime-assignments/:assignmentId/read", (req, res) => {
  try {
    const actor = getActor(req);
    const username = String(req.body?.username || actor || "").trim();
    const assignment = markOwoAssignmentRead(db, req.params.assignmentId, username);
    res.json({ ok: true, assignment });
  } catch (err) {
    handleOwoError(res, err);
  }
});

// Explicit worker digital consent (ACCEPT or DECLINE) with revision lock
overtimeWorkOrderRouter.post("/api/hr/overtime-assignments/:assignmentId/consent", (req, res) => {
  try {
    const actor = getActor(req);
    const username = String(req.body?.username || actor || "").trim();
    const { response, reason, expected_revision } = req.body || {};
    if (!response || !["ACCEPT", "DECLINE"].includes(String(response).toUpperCase())) {
      return res.status(400).json({ error: "response must be ACCEPT or DECLINE" });
    }
    const order = submitWorkerOvertimeConsent(db, {
      assignmentId: req.params.assignmentId,
      username,
      expectedRevision: expected_revision !== undefined ? Number(expected_revision) : undefined,
      response: String(response).toUpperCase() as "ACCEPT" | "DECLINE",
      reason: reason || null,
      ipAddress: req.ip || null,
    });
    invalidatePlanningCache();
    emitProductionUpdate("OWO_CONSENT", { order_id: order.id, project_id: order.project_id });
    logAudit(actor, "OWO_CONSENT", "OVERTIME_ASSIGNMENT", req.params.assignmentId, `${response} on Rev ${order.revision}`);
    res.json({ ok: true, order });
  } catch (err) {
    handleOwoError(res, err);
  }
});
