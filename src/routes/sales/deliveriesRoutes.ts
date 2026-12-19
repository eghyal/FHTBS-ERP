import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole, getActor } from "../../middleware/auth.ts";
import { isValidDailyAuthKey } from "../../utils/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { postDeliveryDispatchJournal, assertAccountingPeriodOpen } from "../../utils/accountingBridge.ts";
import { outboxService } from "../../services/outboxService.ts";
import { generateDNNumber, getDeliveryNoteItemsWithPrices } from "./helpers.ts";
import {
  DeliveryArError,
  getShippableWotsForProject,
  releaseFinishedWotToFg,
  createAndReserveManifest,
  reviseManifestMetadata,
  authorizeManifest,
  dispatchManifest,
  recordDeliveryOutcome,
  quarantineLegacyWaveDeliveries,
  resolveLegacyDeliveryAudit,
} from "../../services/sales/deliveryManifestArService.ts";
import crypto from "crypto";

export function registerDeliveriesRoutes(salesRouter: Router) {
  salesRouter.get(
    "/api/sales/deliveries",
    requireRole([
      "WAREHOUSE",
      "FC",
      "BOD",
      "DIRECTOR",
      "ADMIN",
      "SALES",
      "FINANCE",
      "PRODUCTION",
      "ENGINEERING",
      "PURCHASING",
    ]),
    (req, res) => {
      try {
        const { status } = req.query;
        let query = `
      SELECT dn.*, 
             c.name as customer_name, 
             q.quotation_number, 
             q.title as quotation_title,
             p.name as project_name,
             (SELECT GROUP_CONCAT(p2.id, ', ') FROM projects p2 WHERE p2.deleted_at IS NULL AND COALESCE(p2.status, '') != 'CANCELLED' AND ((dn.quotation_id IS NOT NULL AND p2.quotation_id = dn.quotation_id) OR (dn.project_id IS NOT NULL AND p2.id = dn.project_id))) as project_ids,
             (SELECT GROUP_CONCAT(p2.name, ', ') FROM projects p2 WHERE p2.deleted_at IS NULL AND COALESCE(p2.status, '') != 'CANCELLED' AND ((dn.quotation_id IS NOT NULL AND p2.quotation_id = dn.quotation_id) OR (dn.project_id IS NOT NULL AND p2.id = dn.project_id))) as project_names
      FROM delivery_notes dn
      LEFT JOIN customers c ON dn.customer_id = c.id
      LEFT JOIN quotations q ON dn.quotation_id = q.id
      LEFT JOIN projects p ON dn.project_id = p.id AND p.deleted_at IS NULL AND COALESCE(p.status, '') != 'CANCELLED'
    `;
        let data;
        if (status) {
          query += ` WHERE dn.status = ? ORDER BY dn.created_at DESC`;
          data = db.prepare(query).all(status);
        } else {
          query += ` ORDER BY dn.created_at DESC`;
          data = db.prepare(query).all();
        }
        res.json(data);
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to fetch delivery notes" });
      }
    },
  );

  salesRouter.get(
    "/api/sales/projects/:projectId/shippable-wots",
    requireRole(["WAREHOUSE", "FC", "SALES", "PRODUCTION", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const wots = getShippableWotsForProject(req.params.projectId);
        res.json({ success: true, data: wots });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(500).json({ error: err.message || "Failed to fetch shippable WOTs" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/projects/:projectId/release-wot-fg",
    requireRole(["WAREHOUSE", "PRODUCTION", "FC", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const actor = getActor(req);
        const { wot_id, item_id, uom, target_warehouse, notes } = req.body || {};
        if (!wot_id) {
          return res.status(400).json({ error: "wot_id is required to release FG." });
        }
        const out = releaseFinishedWotToFg({
          project_id: req.params.projectId,
          wot_id,
          item_id,
          uom,
          target_warehouse,
          actor,
          notes,
        });
        logAudit(actor, "RELEASE_WOT_FG", "FINISH_GOOD_RECORD", out.fgr_id, `Released WOT ${wot_id} -> ${out.fgr_number}`);
        res.json({ success: true, data: out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(500).json({ error: err.message || "Failed to release WOT to FG" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/manifests/reserve",
    requireRole(["FC", "SALES", "WAREHOUSE", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const actor = getActor(req);
        const out = createAndReserveManifest({
          ...req.body,
          actor,
        });
        logAudit(actor, "RESERVE_MANIFEST", "DELIVERY_NOTE", out.dn_id, `Reserved manifest ${out.dn_number} with ${out.allocations.length} allocation line(s)`);
        res.json({ success: true, ...out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(500).json({ error: err.message || "Failed to reserve delivery manifest" });
      }
    },
  );

  salesRouter.get(
    "/api/sales/legacy-audit-queue",
    requireRole(["FC", "SALES", "WAREHOUSE", "FINANCE", "BOD", "ADMIN", "SUPERADMIN"]),
    (_req, res) => {
      try {
        quarantineLegacyWaveDeliveries();
        const rows = db
          .prepare(
            `SELECT q.*, p.name as project_name, c.name as customer_name
             FROM legacy_delivery_audit_queue q
             LEFT JOIN projects p ON p.id = q.project_id
             LEFT JOIN delivery_notes dn ON dn.id = q.dn_id
             LEFT JOIN customers c ON c.id = dn.customer_id
             ORDER BY CASE WHEN q.status = 'QUARANTINED_BLOCKED' THEN 0 ELSE 1 END, q.created_at DESC`,
          )
          .all();
        res.json({ success: true, data: rows });
      } catch (err: any) {
        res.status(500).json({ error: err.message || "Failed to load legacy audit queue" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/legacy-audit-queue/:queueId/resolve",
    requireRole(["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const actor = getActor(req);
        const { decision, notes } = req.body || {};
        if (!["VERIFIED_VALID", "QUARANTINED_BLOCKED", "VOID"].includes(String(decision))) {
          return res.status(400).json({ error: "Invalid audit decision" });
        }
        const out = resolveLegacyDeliveryAudit({
          queueId: req.params.queueId,
          decision,
          reviewer: actor,
          notes: String(notes || ""),
        });
        logAudit(actor, "RESOLVE_LEGACY_DELIVERY_AUDIT", "LEGACY_AUDIT", req.params.queueId, `Decision: ${decision} (${notes})`);
        res.json({ success: true, ...out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(500).json({ error: err.message || "Failed to resolve legacy audit" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries",
    requireRole(["FC", "SALES"]),
    (req, res) => {
      try {
        const { customer_id, quotation_id, project_id, remarks, items, police_number, delivery_type, is_partial, delivery_date } =
          req.body;
        if (
          !customer_id ||
          !items ||
          !Array.isArray(items) ||
          items.length === 0
        ) {
          return res.status(400).json({ error: "Missing customer or items" });
        }

        const isPartialDelivery = Boolean(is_partial || delivery_type === "PARTIAL");

        if (!isPartialDelivery) {
          if (quotation_id) {
            const q = db
              .prepare("SELECT * FROM quotations WHERE id = ?")
              .get(quotation_id) as any;
            const relatedProjects = db
              .prepare("SELECT * FROM projects WHERE quotation_id = ?")
              .all(quotation_id) as any[];

            if (relatedProjects.length > 0) {
              const unfinished = relatedProjects.filter(
                (p) =>
                  p.status !== "FINISHED" &&
                  p.status !== "COMPLETED" &&
                  p.status !== "CLOSED",
              );
              if (unfinished.length > 0) {
                const unfinishedList = unfinished
                  .map((p) => `'${p.name}' (${p.status})`)
                  .join(", ");
                return res.status(400).json({
                  error: `Cannot issue Full Delivery Note: Quotation '${q?.quotation_number || quotation_id}' has unfinished project(s): ${unfinishedList}. You may issue a Partial Delivery Note instead if partial shipments are accepted.`,
                });
              }
            }
          } else if (project_id) {
            const proj = db
              .prepare("SELECT * FROM projects WHERE id = ?")
              .get(project_id) as any;
            if (proj) {
              const isProjectFinished =
                proj.status === "FINISHED" ||
                proj.status === "COMPLETED" ||
                proj.status === "CLOSED";
              if (!isProjectFinished) {
                return res.status(400).json({
                  error: `Cannot issue Full Delivery Note: Project '${proj.name}' is currently in '${proj.status}' status. You may issue a Partial Delivery Note instead for completed lots.`,
                });
              }
            }
          }
        }

        const dnId = "DN-" + crypto.randomUUID();
        const dnNumber = generateDNNumber();
        const nowIso = new Date().toISOString();
        const deliveryDateStr = delivery_date || nowIso;

        let resolvedProjectId = project_id || null;
        if (!resolvedProjectId && quotation_id) {
          const firstProj = db
            .prepare("SELECT id FROM projects WHERE quotation_id = ? ORDER BY created_at DESC LIMIT 1")
            .get(quotation_id) as any;
          if (firstProj) resolvedProjectId = firstProj.id;
        }

        const linkedProject = resolvedProjectId
          ? (db
              .prepare(
                `SELECT p.id, p.qty, p.name, COALESCE(p.spk_number, s.spk_number) as spk_number
                 FROM projects p
                 LEFT JOIN spks s ON s.project_id = p.id
                 WHERE p.id = ? LIMIT 1`
              )
              .get(resolvedProjectId) as any)
          : null;

        const linkedFgr = resolvedProjectId
          ? (db
              .prepare(
                "SELECT id, fgr_number FROM finish_good_records WHERE project_id = ? ORDER BY created_at DESC LIMIT 1"
              )
              .get(resolvedProjectId) as any)
          : null;

        // Validate positive quantities & cumulative over-delivery cap against FGR / Quotation
        const requestedTotalQty = items.reduce(
          (sum: number, it: any) => sum + Number(it.qty_delivered || it.qty || it.quantity || 0),
          0
        );
        if (!Number.isFinite(requestedTotalQty) || requestedTotalQty <= 0) {
          return res.status(400).json({ error: "Delivery items must have positive quantities." });
        }

        if (resolvedProjectId) {
          const fgrSumRow = db
            .prepare(
              `SELECT COALESCE(SUM(quantity), 0) as total_fgr_qty
               FROM finish_good_records
               WHERE project_id = ? AND COALESCE(status, 'APPROVED') NOT IN ('VOID', 'CANCELLED', 'REJECTED')`
            )
            .get(resolvedProjectId) as any;
          const approvedFgrQty = Number(fgrSumRow?.total_fgr_qty || 0);

          const priorDnRow = db
            .prepare(
              `SELECT COALESCE(SUM(di.qty), 0) as prior_qty
               FROM delivery_items di
               JOIN delivery_notes dn ON di.dn_id = dn.id
               WHERE dn.project_id = ? AND COALESCE(dn.status, '') NOT IN ('CANCELLED', 'VOID', 'REJECTED')`
            )
            .get(resolvedProjectId) as any;
          const alreadyDeliveredQty = Number(priorDnRow?.prior_qty || 0);

          if (approvedFgrQty > 0 && alreadyDeliveredQty + requestedTotalQty > approvedFgrQty + 1e-6) {
            return res.status(400).json({
              error: `Over-Delivery Blocked: Requested delivery qty (${requestedTotalQty}) plus prior deliveries (${alreadyDeliveredQty}) exceeds QC-approved FGR qty (${approvedFgrQty}) for project '${linkedProject?.name || resolvedProjectId}'.`,
              approved_fgr_qty: approvedFgrQty,
              already_delivered_qty: alreadyDeliveredQty,
              remaining_deliverable_qty: Math.max(0, approvedFgrQty - alreadyDeliveredQty),
            });
          } else if (linkedProject && Number(linkedProject.qty) > 0 && alreadyDeliveredQty + requestedTotalQty > Number(linkedProject.qty) + 1e-6) {
            return res.status(400).json({
              error: `Over-Delivery Blocked: Requested delivery qty (${requestedTotalQty}) plus prior deliveries (${alreadyDeliveredQty}) exceeds ordered project qty (${linkedProject.qty}).`,
            });
          }
        } else if (quotation_id) {
          const qQtyRow = db
            .prepare(
              `SELECT COALESCE(SUM(qty), 0) as q_total_qty FROM quotation_items WHERE quotation_id = ?`
            )
            .get(quotation_id) as any;
          const qTotalOrdered = Number(qQtyRow?.q_total_qty || 0);
          if (qTotalOrdered > 0) {
            const priorQDnRow = db
              .prepare(
                `SELECT COALESCE(SUM(di.qty), 0) as prior_qty
                 FROM delivery_items di
                 JOIN delivery_notes dn ON di.dn_id = dn.id
                 WHERE dn.quotation_id = ? AND COALESCE(dn.status, '') NOT IN ('CANCELLED', 'VOID', 'REJECTED')`
              )
              .get(quotation_id) as any;
            const priorQDelivered = Number(priorQDnRow?.prior_qty || 0);
            if (priorQDelivered + requestedTotalQty > qTotalOrdered + 1e-6) {
              return res.status(400).json({
                error: `Over-Delivery Blocked: Cumulative delivery qty (${priorQDelivered + requestedTotalQty}) exceeds Quotation ordered qty (${qTotalOrdered}).`,
              });
            }
          }
        }

        // Validate every delivery line references a registered Master SKU (no silent $0 ghost SKU creation)
        const resolvedItems: Array<{ item_id: string; qty: number; uom: string; remarks: string | null }> = [];
        for (const item of items) {
          const itemQty = Number(item.qty_delivered || item.qty || item.quantity || 0);
          if (!Number.isFinite(itemQty) || itemQty <= 0) {
            return res.status(400).json({ error: "Each delivery item must have a quantity greater than 0." });
          }
          const candidateId = item.item_id || null;
          const candidateCode = item.item_code || (resolvedProjectId ? `FG-${resolvedProjectId}` : null);
          let matchedMaster: any = null;
          if (candidateId) {
            matchedMaster = db
              .prepare("SELECT id, item_code, name, uom FROM items WHERE id = ? OR item_code = ? LIMIT 1")
              .get(candidateId, candidateId);
          }
          if (!matchedMaster && candidateCode) {
            matchedMaster = db
              .prepare("SELECT id, item_code, name, uom FROM items WHERE item_code = ? LIMIT 1")
              .get(candidateCode);
          }
          if (!matchedMaster) {
            return res.status(400).json({
              error: `Invalid SKU: Item '${item.item_code || item.item_name || item.item_id || "Unknown"}' is not registered in Master Inventory or Finished Goods. Release FGR or select a valid Master SKU first.`,
            });
          }
          resolvedItems.push({
            item_id: matchedMaster.id,
            qty: itemQty,
            uom: item.uom || matchedMaster.uom || "Unit",
            remarks: item.remarks || null,
          });
        }

        const fgrId = req.body.fgr_id || linkedFgr?.id || null;
        const fgrNumber = req.body.fgr_number || linkedFgr?.fgr_number || null;
        const spkNumber = req.body.spk_number || linkedProject?.spk_number || null;
        const fulfillmentMode = req.body.fulfillment_mode || (resolvedProjectId ? "MTO" : "MTS");

        db.transaction(() => {
          db.prepare(
            "INSERT INTO delivery_notes (id, dn_number, customer_id, quotation_id, project_id, remarks, police_number, delivery_type, is_partial, fgr_id, fgr_number, spk_number, fulfillment_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          ).run(
            dnId,
            dnNumber,
            customer_id,
            quotation_id || null,
            resolvedProjectId,
            remarks || null,
            police_number || null,
            isPartialDelivery ? "PARTIAL" : "FULL",
            isPartialDelivery ? 1 : 0,
            fgrId,
            fgrNumber,
            spkNumber,
            fulfillmentMode
          );

          const insertItem = db.prepare(
            "INSERT INTO delivery_items (id, dn_id, item_id, qty, uom, remarks) VALUES (?, ?, ?, ?, ?, ?)",
          );
          for (const ri of resolvedItems) {
            insertItem.run(
              "DNI-" + crypto.randomUUID(),
              dnId,
              ri.item_id,
              ri.qty,
              ri.uom,
              ri.remarks,
            );
          }

          outboxService.enqueue(
            db,
            "DELIVERY_NOTES",
            dnId,
            "CREATE",
            {
              id: dnId,
              dn_number: dnNumber,
              customer_id,
              project_id: resolvedProjectId,
              quotation_id: quotation_id || null,
              status: "DRAFTED",
              delivery_date: deliveryDateStr,
              created_at: nowIso,
            },
            "BOTH"
          );
        })();

        res.json({ success: true, id: dnId, dn_number: dnNumber });
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to create Delivery Note" });
      }
    },
  );

  salesRouter.get(
    "/api/sales/deliveries/:id",
    requireRole(["WAREHOUSE", "FC", "SALES", "FINANCE"]),
    (req, res) => {
      try {
        const dn = db
          .prepare(
            `
      SELECT dn.*, 
             c.name as customer_name, c.address as customer_address, c.code as customer_code, c.phone as customer_phone, c.email as customer_email,
             q.quotation_number, q.title as quotation_title,
             p.name as project_name,
             (SELECT GROUP_CONCAT(p2.name, ', ') FROM projects p2 WHERE (dn.quotation_id IS NOT NULL AND p2.quotation_id = dn.quotation_id) OR (dn.project_id IS NOT NULL AND p2.id = dn.project_id)) as project_names
      FROM delivery_notes dn
      LEFT JOIN customers c ON dn.customer_id = c.id
      LEFT JOIN quotations q ON dn.quotation_id = q.id
      LEFT JOIN projects p ON dn.project_id = p.id
      WHERE dn.id = ?
    `,
          )
          .get(req.params.id) as any;

        if (!dn) return res.status(404).json({ error: "Delivery not found" });

        dn.items = getDeliveryNoteItemsWithPrices(dn.id);

        dn.signatures = db
          .prepare(
            `
      SELECT * FROM dn_signatures WHERE dn_id = ?
    `,
          )
          .all(req.params.id);

        dn.allocations = db
          .prepare(
            `SELECT * FROM manifest_wot_allocations WHERE dn_id = ? ORDER BY created_at ASC`,
          )
          .all(req.params.id);

        dn.outcomes = db
          .prepare(
            `SELECT * FROM delivery_outcomes WHERE dn_id = ? ORDER BY recorded_at DESC`,
          )
          .all(req.params.id);

        res.json(dn);
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Failed to fetch Dn details" });
      }
    },
  );

  salesRouter.put(
    "/api/sales/deliveries/:id",
    requireRole(["SALES", "FC"]),
    (req, res) => {
      try {
        const { customer_id, quotation_id, project_id, remarks, police_number, items } =
          req.body;
        const dnId = req.params.id;

        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(dnId) as any;
        if (!dn) return res.status(404).json({ error: "Delivery not found" });

        const lockedStatuses = ["AUTHORIZED", "PENDING_DELIVERY", "IN_DELIVERY", "DELIVERED"];
        if (lockedStatuses.includes(String(dn.status || "").toUpperCase())) {
          return res.status(400).json({
            error: `Cannot edit Delivery Note '${dn.dn_number}' in '${dn.status}' status. Only DRAFT or REVISION delivery notes can be edited.`,
          });
        }

        const isPartialDn = Boolean(dn.is_partial || dn.delivery_type === "PARTIAL");

        if (!isPartialDn && quotation_id) {
          const q = db
            .prepare("SELECT * FROM quotations WHERE id = ?")
            .get(quotation_id) as any;
          const relatedProjects = db
            .prepare("SELECT * FROM projects WHERE quotation_id = ?")
            .all(quotation_id) as any[];

          if (relatedProjects.length > 0) {
            const unfinished = relatedProjects.filter(
              (p) =>
                p.status !== "FINISHED" &&
                p.status !== "COMPLETED" &&
                p.status !== "CLOSED",
            );
            if (unfinished.length > 0) {
              const unfinishedList = unfinished
                .map((p) => `'${p.name}' (${p.status})`)
                .join(", ");
              return res.status(400).json({
                error: `Cannot issue Full Delivery Note: Quotation '${q?.quotation_number || quotation_id}' has unfinished project(s): ${unfinishedList}.`,
              });
            }
          }
        } else if (!isPartialDn && project_id) {
          const proj = db
            .prepare("SELECT * FROM projects WHERE id = ?")
            .get(project_id) as any;
          if (proj) {
            const isProjectFinished =
              proj.status === "FINISHED" ||
              proj.status === "COMPLETED" ||
              proj.status === "CLOSED";
            if (!isProjectFinished) {
              return res.status(400).json({
                error: `Cannot issue Full Delivery Note: Project '${proj.name}' is currently in '${proj.status}' status.`,
              });
            }
          }
        }

        // Validate every updated item exists in Master Inventory
        const validatedPutItems: Array<{ item_id: string; qty: number; uom: string; remarks: string | null }> = [];
        for (const item of items || []) {
          const qVal = Number(item.qty || item.qty_delivered || 0);
          if (!Number.isFinite(qVal) || qVal <= 0) {
            return res.status(400).json({ error: "All delivery items must have a quantity greater than 0." });
          }
          const found = db
            .prepare("SELECT id, uom FROM items WHERE id = ? OR item_code = ? LIMIT 1")
            .get(item.item_id || "__NONE__", item.item_code || item.item_id || "__NONE__") as any;
          if (!found) {
            return res.status(400).json({
              error: `Invalid SKU: Item '${item.item_code || item.item_id}' does not exist in Master Inventory.`,
            });
          }
          validatedPutItems.push({
            item_id: found.id,
            qty: qVal,
            uom: item.uom || found.uom || "Unit",
            remarks: item.remarks || null,
          });
        }

        db.transaction(() => {
          const nextRev = Number(dn.revision_version || 1) + 1;
          db.prepare(
            `
            UPDATE delivery_notes 
            SET customer_id = ?, quotation_id = ?, project_id = ?, remarks = ?, police_number = ?,
                status = 'DRAFT', revision_note = NULL, revision_version = ?, authorized_version = 0
            WHERE id = ?
          `,
          ).run(
            customer_id,
            quotation_id || null,
            project_id || null,
            remarks || null,
            police_number || null,
            nextRev,
            dnId,
          );

          db.prepare("DELETE FROM delivery_items WHERE dn_id = ?").run(dnId);

          const insertItem = db.prepare(
            "INSERT INTO delivery_items (id, dn_id, item_id, qty, uom, remarks) VALUES (?, ?, ?, ?, ?, ?)",
          );

          for (const item of validatedPutItems) {
            insertItem.run(
              "DNI-" + Math.random().toString(36).substr(2, 9),
              dnId,
              item.item_id,
              item.qty,
              item.uom,
              item.remarks,
            );
          }
        })();

        logAudit(
          (req.headers["x-user-email"] as string) || null,
          "UPDATE_DELIVERY",
          "DELIVERY_NOTE",
          dnId,
          `Revised delivery note ${dn.dn_number} (bumped revision_version & reset authorization)`,
        );

        res.json({ success: true, id: dnId, authorized_version: 0 });
      } catch (error: any) {
        console.error(error);
        res
          .status(500)
          .json({
            error: "Failed to update delivery note",
            details: error.message,
          });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/revise-metadata",
    requireRole(["SALES", "FC", "WAREHOUSE", "ADMIN"]),
    (req, res) => {
      try {
        const out = reviseManifestMetadata(req.params.id, req.body || {});
        res.json({ success: true, ...out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message });
        }
        res.status(500).json({ error: err.message || "Failed to revise manifest metadata" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/authorize",
    requireRole([
      "SALES",
      "WAREHOUSE",
      "FC",
      "BOD",
      "DIRECTOR",
      "ADMIN",
      "SUPERADMIN",
    ]),
    (req, res) => {
      const userRole = (req as any).userRole;
      const userLevel = (req as any).userLevel;
      const username = getActor(req);
      const { pin, auth_pin } = req.body || {};
      const suppliedPin = String(pin || auth_pin || "").trim();

      if (!suppliedPin || !isValidDailyAuthKey(username, suppliedPin)) {
        return res.status(400).json({
          error: "Valid Daily Internal Auth Key (PIN) is strictly required to authorize a Delivery Note.",
          requires_pin: true,
        });
      }

      const isExec = [
        "FC",
        "BOD",
        "DIRECTOR",
        "ADMIN",
        "SUPERADMIN",
        "SUPER_ADMIN",
        "GOD_MODE",
      ].includes(userRole);

      if (
        !isExec &&
        userLevel !== "SUPER_ADMIN" &&
        userLevel !== "MANAGER"
      ) {
        return res.status(403).json({
          error:
            "Access denied. Only Department Managers or Executive accounts can authorize delivery notes.",
        });
      }

      try {
        const dnId = req.params.id;
        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(dnId) as any;

        if (!dn) {
          return res.status(404).json({ error: "Delivery note not found" });
        }

        if (dn.status !== "DRAFT" && dn.status !== "DRAFTED" && dn.status !== "REVISION") {
          return res.status(400).json({
            error: `Cannot authorize delivery note in '${dn.status}' status. Only DRAFT or REVISION notes can be authorized.`,
          });
        }

        const out = authorizeManifest(dnId, username);

        logAudit(
          username,
          "AUTHORIZE_DELIVERY",
          "DELIVERY_NOTE",
          dnId,
          `Authorized delivery note ${dn.dn_number} v${out.authorized_version} by Manager/Executive`,
        );

        res.json({
          success: true,
          authorized_version: out.authorized_version,
          message: "Delivery note authorized successfully and forwarded to Warehouse.",
        });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message });
        }
        console.error(err);
        res.status(500).json({
          error: "Failed to authorize delivery note",
          details: err.message,
        });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/revise-dn",
    requireRole([
      "WAREHOUSE",
      "SALES",
      "FC",
      "BOD",
      "DIRECTOR",
      "ADMIN",
      "SUPERADMIN",
    ]),
    (req, res) => {
      const userRole = (req as any).userRole;
      const userLevel = (req as any).userLevel;
      const username = getActor(req);
      const { pin } = req.body || {};

      if (pin && !isValidDailyAuthKey(username, pin)) {
        return res.status(400).json({ error: "Invalid authorization PIN" });
      }

      const isExec = [
        "FC",
        "BOD",
        "DIRECTOR",
        "ADMIN",
        "SUPERADMIN",
      ].includes(userRole);
      if (!isExec && userLevel !== "MANAGER") {
        return res.status(403).json({
          error:
            "Access denied. Only Managers or Executive accounts can revise deliveries.",
        });
      }
      try {
        const { dn_id, revision_note } = req.body;
        if (!revision_note) {
          return res.status(400).json({ error: "Revision note is required" });
        }

        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(dn_id) as any;
        if (!dn) {
          return res.status(404).json({ error: "Delivery not found" });
        }

        db.prepare(
          "UPDATE delivery_notes SET status = 'REVISION', revision_note = ? WHERE id = ?",
        ).run(revision_note, dn_id);

        logAudit(
          (req.headers["x-user-email"] as string) || null,
          "REVISE_DELIVERY",
          "DELIVERY_NOTE",
          dn_id,
          `Revise delivery note ${dn.dn_number} with note: ${revision_note}`,
        );

        res.json({ success: true, message: "Delivery marked for revision" });
      } catch (err: any) {
        console.error(err);
        res
          .status(500)
          .json({ error: "Failed to revise delivery", details: err.message });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/dispatch",
    requireRole(["WAREHOUSE", "FC", "SALES", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const actor = getActor(req);
        const out = dispatchManifest({
          dn_id: req.params.id,
          actor,
          file_url: req.body?.file_url,
        });
        logAudit(actor, "DISPATCH_MANIFEST", "DELIVERY_NOTE", req.params.id, `Dispatched manifest ${out.dn_number} (${out.billing_trigger_mode})`);
        res.json({ success: true, ...out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(err?.message?.includes("PERIOD") ? 400 : 500).json({ error: err.message || "Failed to dispatch manifest" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/pod-outcome",
    requireRole(["WAREHOUSE", "FC", "SALES", "ADMIN", "SUPERADMIN"]),
    (req, res) => {
      try {
        const actor = getActor(req);
        const out = recordDeliveryOutcome({
          ...req.body,
          dn_id: req.params.id,
          actor,
        });
        logAudit(actor, "RECORD_POD_OUTCOME", "DELIVERY_NOTE", req.params.id, `POD ${out.outcome_status} (accepted=${out.billable_qty})`);
        res.json({ success: true, ...out });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        res.status(500).json({ error: err.message || "Failed to record delivery outcome" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/upload-dispatch",
    requireRole(["WAREHOUSE", "FC", "SALES"]),
    (req, res) => {
      const userRole = (req as any).userRole;
      if (
        userRole !== "FC" &&
        userRole !== "WAREHOUSE" &&
        userRole !== "SALES"
      ) {
        return res.status(403).json({
          error:
            "Access denied. Warehouse, Sales or FC accounts can authorize delivery dispatch approvals.",
        });
      }
      try {
        const { file_url } = req.body;
        const username = getActor(req);
        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(req.params.id) as any;
        if (!dn) return res.status(404).json({ error: "Delivery not found" });

        // Guard stale authorization & legacy quarantine before delegating or running legacy fallback
        if (Number(dn.is_legacy_quarantined || 0) === 1) {
          return res.status(409).json({
            code: "LEGACY_QUARANTINED_BLOCKED",
            error: `Quarantined manifest '${dn.dn_number}' cannot be dispatched.`,
          });
        }
        if (Number(dn.authorized_version || 0) > 0 && Number(dn.authorized_version) !== Number(dn.revision_version || 1)) {
          return res.status(409).json({
            code: "STALE_AUTHORIZATION",
            error: `Manifest '${dn.dn_number}' was edited after authorization (rev ${dn.revision_version} != auth ${dn.authorized_version}). Re-authorize required.`,
          });
        }

        const allocCnt = Number(
          (db.prepare("SELECT COUNT(*) as cnt FROM manifest_wot_allocations WHERE dn_id = ? AND status != 'CANCELLED'").get(dn.id) as any)?.cnt || 0,
        );
        if (allocCnt > 0) {
          const out = dispatchManifest({
            dn_id: dn.id,
            actor: username,
            file_url,
          });
          return res.json({ success: true, ...out });
        }

        const dnStatusUpper = String(dn.status || "").toUpperCase();
        if (dnStatusUpper !== "AUTHORIZED") {
          return res.status(400).json({
            error:
              dnStatusUpper === "IN_DELIVERY" || dnStatusUpper === "DELIVERED"
                ? `Delivery Note '${dn.dn_number}' has already been dispatched (status: ${dn.status}).`
                : `Sequential Gate Blocked: Delivery Note '${dn.dn_number}' must be AUTHORIZED by Manager/SPV before Warehouse can dispatch goods (current status: ${dn.status}).`,
          });
        }

        const items = db
          .prepare("SELECT * FROM delivery_items WHERE dn_id = ?")
          .all(req.params.id) as any[];
        if (items.length === 0) {
          return res.status(400).json({ error: "Delivery Note has no items to dispatch." });
        }

        const isMtsDelivery = String(dn.fulfillment_mode || "").toUpperCase() === "MTS";

        assertAccountingPeriodOpen(db);
        db.transaction(() => {
          const moveHist = db.prepare(
            "INSERT INTO stock_movements (id, item_id, type, qty, reference_id, recorded_by, project_id) VALUES (?, ?, 'RELEASE', ?, ?, ?, ?)",
          );

          const rawItemIds = items.map((i: any) => i.item_id).filter(Boolean);
          const itemLookupMap = new Map<string, string>();
          if (rawItemIds.length > 0) {
            const placeholders = rawItemIds.map(() => "?").join(",");
            const foundItems = db.prepare(`SELECT id, item_code FROM items WHERE id IN (${placeholders}) OR item_code IN (${placeholders})`).all(...rawItemIds, ...rawItemIds) as any[];
            for (const fi of foundItems) {
              itemLookupMap.set(fi.id, fi.id);
              if (fi.item_code) itemLookupMap.set(fi.item_code, fi.id);
            }
          }

          for (const item of items) {
            const actualItemId = itemLookupMap.get(item.item_id) || item.item_id;
            const qtyNeeded = Math.max(0, Number(item.qty) || 0);

            db.prepare(
              "INSERT OR IGNORE INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock) VALUES (?, 0, 0, 0, 0, 0)",
            ).run(actualItemId);

            const invRow = db
              .prepare(
                "SELECT COALESCE(physical_qty, 0) as physical_qty, COALESCE(free_stock, 0) as free_stock, COALESCE(allocated_stock, 0) as allocated_stock, COALESCE(reserved_qty, 0) as reserved_qty FROM inventory WHERE item_id = ?"
              )
              .get(actualItemId) as any;

            const availAllocated = Math.max(0, Number(invRow?.allocated_stock || 0));
            const availFree = Math.max(0, Number(invRow?.free_stock || 0));
            const availPhysical = Math.max(0, Number(invRow?.physical_qty || 0));

            const takeFromAllocated = isMtsDelivery ? Math.min(qtyNeeded, availAllocated) : 0;
            const takeFromFree = Math.max(0, Number((qtyNeeded - takeFromAllocated).toFixed(4)));

            if (availPhysical + 1e-6 < qtyNeeded || availFree + 1e-6 < takeFromFree) {
              throw new Error(
                `Insufficient Warehouse stock for item ${actualItemId}. Needed: ${qtyNeeded}, Physical: ${availPhysical}, Free: ${availFree}, Allocated: ${availAllocated}`
              );
            }

            const updateInv = db.prepare(
              `UPDATE inventory 
               SET allocated_stock = MAX(0, COALESCE(allocated_stock, 0) - ?),
                   reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?),
                   free_stock = MAX(0, COALESCE(free_stock, 0) - ?),
                   available_qty = MAX(0, COALESCE(available_qty, 0) - ?),
                   physical_qty = MAX(0, COALESCE(physical_qty, 0) - ?)
               WHERE item_id = ? AND COALESCE(physical_qty, 0) >= ?`
            ).run(takeFromAllocated, takeFromAllocated, takeFromFree, takeFromFree, qtyNeeded, actualItemId, qtyNeeded);
            
            if (updateInv.changes === 0) {
              throw new Error(`Insufficient stock for item ${actualItemId}`);
            }

            moveHist.run(
              "SMV-" + crypto.randomUUID(),
              actualItemId,
              qtyNeeded,
              dn.id,
              username,
              dn.project_id || null,
            );
          }

          db.prepare(
            `
          INSERT INTO dn_signatures (id, dn_id, role, signer_name, file_url) 
          VALUES (?, ?, ?, ?, ?)
       `,
          ).run(
            "DNS-" + crypto.randomUUID(),
            dn.id,
            "DISPATCH_PHASE",
            username,
            file_url,
          );

          db.prepare(
            "UPDATE delivery_notes SET status = 'IN_DELIVERY', shipped_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(req.params.id);
        })();

        try {
          const dnCostRow = db.prepare(`
            SELECT COALESCE(SUM(di.qty * COALESCE(i.unit_price, 0)), 0) as total_cogs
            FROM delivery_items di
            LEFT JOIN items i ON di.item_id = i.id
            WHERE di.dn_id = ?
          `).get(req.params.id) as { total_cogs: number };

          const totalCogs = Number(dnCostRow?.total_cogs || 0);
          if (totalCogs > 0) {
            postDeliveryDispatchJournal(db, {
              dn_id: req.params.id,
              dn_number: dn.dn_number || req.params.id,
              total_cogs: totalCogs,
              user: username || "WAREHOUSE",
            });
          }
        } catch (dnAccErr) {
          console.error("Automated Accounting postDeliveryDispatchJournal error:", dnAccErr);
        }

        res.json({ success: true });
      } catch (err: any) {
        if (err instanceof DeliveryArError) {
          return res.status(err.status).json({ code: err.code, error: err.message, details: err.details });
        }
        console.error(err);
        res
          .status(500)
          .json({ error: err.message || "Failed to dispatch delivery" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/start-delivery",
    requireRole(["FC", "SALES", "WAREHOUSE"]),
    (req, res) => {
      try {
        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(req.params.id) as any;
        if (!dn) return res.status(404).json({ error: "Delivery not found" });

        if (dn.status !== "PENDING_DELIVERY") {
          return res.status(400).json({
            error:
              "Cannot start delivery. Warehouse must authorize dispatch first.",
          });
        }

        db.transaction(() => {
          db.prepare(
            "UPDATE delivery_notes SET status = 'IN_DELIVERY', shipped_at = COALESCE(shipped_at, CURRENT_TIMESTAMP) WHERE id = ?",
          ).run(req.params.id);
        })();
        res.json({ success: true });
      } catch (err: any) {
        console.error(err);
        res
          .status(500)
          .json({ error: err.message || "Failed to start delivery" });
      }
    },
  );

  salesRouter.post(
    "/api/sales/deliveries/:id/finish-delivery",
    requireRole(["FC", "SALES", "WAREHOUSE"]),
    (req, res) => {
      try {
        const { file_url } = req.body;
        const username = (req.headers["x-user-email"] ||
          req.headers["remote-user"] ||
          req.headers["x-forwarded-user"]) as string;
        const dn = db
          .prepare("SELECT * FROM delivery_notes WHERE id = ?")
          .get(req.params.id) as any;
        if (!dn) return res.status(404).json({ error: "Delivery not found" });
        if (dn.status !== "IN_DELIVERY" && dn.status !== "PENDING_DELIVERY")
          return res.status(400).json({ error: "DN must be IN_DELIVERY or PENDING_DELIVERY" });

        db.transaction(() => {
          db.prepare(
            `
          INSERT INTO dn_signatures (id, dn_id, role, signer_name, file_url) 
          VALUES (?, ?, ?, ?, ?)
       `,
          ).run(
            "DNS-" + crypto.randomUUID(),
            dn.id,
            "PARTY_2",
            username,
            file_url,
          );

          db.prepare(
            "UPDATE delivery_notes SET status = 'DELIVERED', delivered_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(req.params.id);
        })();
        res.json({ success: true });
      } catch (err) {
        res.status(500).json({ error: "Failed to finish delivery" });
      }
    },
  );
}
