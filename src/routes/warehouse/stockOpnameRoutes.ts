import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole, getActor, type AuthenticatedRequest, EXECUTIVE_ROLES } from "../../middleware/auth.ts";
import { validateBody } from "../../middleware/validate.ts";
import { StockAdjustmentSchema, StockTransferSchema } from "../../schemas/index.ts";
import { inventoryService } from "../../services/inventoryService.ts";
import { cacheService } from "../../services/cacheService.ts";
import { outboxService } from "../../services/outboxService.ts";
import { logAudit } from "../../utils/audit.ts";
import { syncCollectionToFirestore } from "../../db/firebaseSync.ts";
import { postJournalEntry, postStoVarianceJournal, assertAccountingPeriodOpen } from "../../utils/accountingBridge.ts";
import { isValidDailyAuthKey } from "../../utils/auth.ts";
import { resolvePeriodKey, ensurePeriodClosingChecklist } from "../../utils/bookClosingCalculator.ts";
import {
  getNextCategorySequence,
  generateSmartSku,
} from "../../utils/autoCoding.ts";
import { WarehouseDomainError } from "../../services/warehouse/locationService.ts";
import {
  resolveLocationId,
  adjustLocationStockDelta,
} from "../../services/warehouse/ledgerLocationService.ts";
import crypto from "crypto";


export const stockOpnameRouter = Router();

    // ============================================================================
    // ON-DEMAND STOCK TAKING OPNAME (STO) API
    // Form Submission -> Stage 1: Warehouse SPV/Manager PIN -> Stage 2: Finance PIN
    // Scope: Raw Materials / Non-FG Stock + WIP on WOT (Finished Goods Excluded)
    // ============================================================================
    function normalizeStoStatus(rawStatus?: string | null): "DRAFTED" | "PENDING_FINANCE" | "REVISION" | "AUTHORIZED" {
      const s = String(rawStatus || "").trim().toUpperCase();
      if (s === "AUTHORIZED") return "AUTHORIZED";
      if (s === "PENDING_FINANCE" || s === "SUBMITTED" || s === "WH_APPROVED") return "PENDING_FINANCE";
      if (s === "REVISION" || s === "REJECTED") return "REVISION";
      return "DRAFTED";
    }

    function isExcludedFromSto(item: {
      type?: string | null;
      item_type?: string | null;
      item_code?: string | null;
      category?: string | null;
    }): boolean {
      const t = String(item.type || "").trim().toUpperCase();
      const it = String(item.item_type || "").trim().toUpperCase();
      const code = String(item.item_code || "").trim().toUpperCase();
      const cat = String(item.category || "").trim().toUpperCase();
      const isMachine =
        t === "MACHINE" ||
        it === "MACHINE" ||
        code.startsWith("MC - ") ||
        code.startsWith("MC-") ||
        cat.includes("MACHIN");
      const isFinishedGood =
        t === "FINISH_GOOD" ||
        t === "FINISHED" ||
        it === "FINISH_GOOD" ||
        it === "FINISHED" ||
        cat === "FINISH_GOOD" ||
        cat === "FINISHED" ||
        code.startsWith("FG - ") ||
        code.startsWith("FG-");
      return isMachine || isFinishedGood;
    }

    function loadActiveWotWipCatalog() {
      // Load active WOTs from work_order_tickets joined with projects, plus fallback to active projects with BOMs
      const wotRows: any[] = [];
      try {
        const tickets = db
          .prepare(`
            SELECT
              w.id as wot_id,
              COALESCE(NULLIF(w.wot_number, ''), NULLIF(w.lot_number, ''), w.id) as wot_number,
              w.project_id,
              COALESCE(w.qty, w.lot_size, 1) as wot_qty,
              COALESCE(w.status, 'IN_PROGRESS') as wot_status,
              p.spk_number,
              p.name as project_name,
              p.customer_name,
              COALESCE(p.qty, 1) as project_qty
            FROM work_order_tickets w
            LEFT JOIN projects p ON w.project_id = p.id
            WHERE COALESCE(UPPER(w.status), 'IN_PROGRESS') NOT IN ('COMPLETED', 'DONE', 'CANCELLED', 'ARCHIVED')
            ORDER BY w.created_at DESC
          `)
          .all() as any[];
        wotRows.push(...tickets);
      } catch {
        // Fallback if table columns differ
      }

      // Also include active projects (SPK) that have BOMs or dispatches even if no separate ticket row exists yet
      try {
        const existingProjectIds = new Set(wotRows.map((w) => w.project_id).filter(Boolean));
        const activeProjects = db
          .prepare(`
            SELECT
              p.id as project_id,
              p.spk_number,
              p.name as project_name,
              p.customer_name,
              COALESCE(p.qty, 1) as project_qty,
              COALESCE(p.status, 'IN_PROGRESS') as project_status
            FROM projects p
            WHERE COALESCE(UPPER(p.status), 'IN_PROGRESS') NOT IN ('COMPLETED', 'DONE', 'DELIVERED', 'CANCELLED')
              AND EXISTS (SELECT 1 FROM boms b WHERE b.project_id = p.id)
            ORDER BY p.created_at DESC
          `)
          .all() as any[];

        for (const proj of activeProjects) {
          if (!existingProjectIds.has(proj.project_id)) {
            wotRows.push({
              wot_id: proj.project_id,
              wot_number: proj.spk_number || proj.project_id,
              project_id: proj.project_id,
              wot_qty: Number(proj.project_qty || 1),
              wot_status: proj.project_status,
              spk_number: proj.spk_number || proj.project_id,
              project_name: proj.project_name,
              customer_name: proj.customer_name,
              project_qty: Number(proj.project_qty || 1),
            });
          }
        }
      } catch {
        // Ignore fallback errors
      }

      // Load BOM materials and dispatched quantities per project
      const bomRows = db
        .prepare(`
          SELECT
            b.project_id,
            b.item_id,
            SUM(COALESCE(b.required_qty, 0)) as bom_required_qty,
            MAX(COALESCE(b.unit_price, 0)) as bom_unit_price,
            i.item_code,
            i.name as item_name,
            i.type as item_type,
            i.category,
            i.uom,
            COALESCE(
              (SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0),
              NULLIF(i.unit_price, 0),
              MAX(COALESCE(b.unit_price, 0)),
              0
            ) as resolved_unit_price
          FROM boms b
          JOIN items i ON b.item_id = i.id
          WHERE i.deleted_at IS NULL
          GROUP BY b.project_id, b.item_id
        `)
        .all() as any[];

      let dispatchRows: any[] = [];
      try {
        dispatchRows = db
          .prepare(`
            SELECT
              md.project_id,
              md.item_id,
              SUM(COALESCE(md.qty, 0)) as dispatched_qty
            FROM material_dispatches md
            WHERE COALESCE(UPPER(md.status), 'DISPATCHED') != 'CANCELLED'
            GROUP BY md.project_id, md.item_id
          `)
          .all() as any[];
      } catch {
        dispatchRows = [];
      }

      const dispatchMap = new Map<string, number>();
      for (const d of dispatchRows) {
        dispatchMap.set(`${d.project_id}::${d.item_id}`, Number(d.dispatched_qty || 0));
      }

      const bomsByProject = new Map<string, any[]>();
      for (const b of bomRows) {
        if (isExcludedFromSto(b)) continue;
        const list = bomsByProject.get(b.project_id) || [];
        list.push(b);
        bomsByProject.set(b.project_id, list);
      }

      return wotRows.map((w) => {
        const projBoms = bomsByProject.get(w.project_id) || [];
        const ratio =
          Number(w.project_qty || 0) > 0 && Number(w.wot_qty || 0) > 0
            ? Math.min(1, Number(w.wot_qty) / Number(w.project_qty))
            : 1;

        const materials = projBoms.map((b) => {
          const dispatchedTotal = dispatchMap.get(`${w.project_id}::${b.item_id}`) || 0;
          const baseExpected =
            dispatchedTotal > 0 ? dispatchedTotal * ratio : Number(b.bom_required_qty || 0) * ratio;
          const expectedWipQty = Math.round(Math.max(0, baseExpected) * 1000) / 1000;
          return {
            item_id: b.item_id,
            item_code: b.item_code,
            item_name: b.item_name,
            item_type: b.item_type || "RAW",
            category: b.category || b.item_type || "RAW",
            uom: b.uom || "PCS",
            unit_price: Number(b.resolved_unit_price || 0),
            bom_required_qty: Number(b.bom_required_qty || 0),
            dispatched_qty: dispatchedTotal,
            expected_wip_qty: expectedWipQty,
          };
        });

        return {
          wot_id: w.wot_id,
          wot_number: w.wot_number,
          project_id: w.project_id,
          spk_number: w.spk_number || w.wot_number,
          project_name: w.project_name || w.spk_number || w.wot_number,
          customer_name: w.customer_name || "",
          wot_qty: Number(w.wot_qty || 1),
          wot_status: w.wot_status || "IN_PROGRESS",
          materials,
        };
      });
    }

    stockOpnameRouter.get(
      "/api/inventory/sto",
      requireRole(["WAREHOUSE", "FINANCE", "FC", "BOD", "ADMIN", "SUPERADMIN", "PPIC", "PURCHASING", "QA_QC", "PRODUCTION"]),
      (req, res) => {
        try {
          const requestedPeriod = String(req.query.period_key || "").trim();
          const periodKey = /^\d{4}-\d{2}$/.test(requestedPeriod)
            ? requestedPeriod
            : resolvePeriodKey(null, null, requestedPeriod);

          // Load all STO sessions (on-demand history + ongoing queue)
          const rawSessions = db
            .prepare(`
              SELECT * FROM sto_sessions
              ORDER BY created_at DESC
              LIMIT 100
            `)
            .all() as any[];

          const itemsStmt = db.prepare(
            "SELECT * FROM sto_session_items WHERE sto_id = ? ORDER BY line_type ASC, item_code ASC",
          );

          const allSessions = rawSessions.map((s) => {
            const sItems = itemsStmt.all(s.id) as any[];
            const rawCount = sItems.filter((i) => (i.line_type || "RAW_MATERIAL") !== "WIP_WOT").length;
            const wipCount = sItems.filter((i) => i.line_type === "WIP_WOT").length;
            const canonicalStatus = normalizeStoStatus(s.status);
            return {
              ...s,
              canonical_status: canonicalStatus,
              spv_authorized_by: s.spv_authorized_by || s.warehouse_authorized_by || null,
              spv_authorized_at: s.spv_authorized_at || s.warehouse_authorized_at || null,
              revision_note: s.revision_note || s.rejection_reason || null,
              raw_item_count: rawCount,
              wip_item_count: wipCount,
              items: sItems,
            };
          });

          // Live catalog of countable Raw Materials & Non-FG Warehouse Items (strictly exclude FG & MACHINE)
          const allCatalogRows = db
            .prepare(`
              SELECT
                i.id as item_id,
                i.item_code,
                i.name as item_name,
                i.type as item_type,
                i.category,
                i.uom,
                COALESCE(
                  (SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0),
                  NULLIF(i.unit_price, 0),
                  NULLIF(i.selling_price, 0),
                  0
                ) as unit_price,
                COALESCE(inv.free_stock, 0) as erp_free_stock,
                COALESCE(inv.allocated_stock, COALESCE(inv.reserved_qty, 0)) as allocated_stock,
                COALESCE(NULLIF(inv.physical_qty, 0), COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0)) as erp_physical_qty
              FROM items i
              LEFT JOIN inventory inv ON i.id = inv.item_id
              WHERE i.deleted_at IS NULL
              ORDER BY i.item_code ASC
            `)
            .all() as any[];

          const catalogItems = allCatalogRows.filter((c) => !isExcludedFromSto(c));
          const activeWots = loadActiveWotWipCatalog();

          const periodSessions = requestedPeriod
            ? allSessions.filter(
                (s) =>
                  s.period_key === periodKey ||
                  String(s.opname_date || "").slice(0, 7) === periodKey,
              )
            : allSessions;

          const activeSession = periodSessions[0] || allSessions[0] || null;
          const allPendingSessions = allSessions.filter(
            (s) => s.canonical_status === "PENDING_FINANCE" || s.canonical_status === "DRAFTED",
          );

          res.json({
            success: true,
            period_key: periodKey,
            active_session: activeSession,
            items: activeSession?.items || [],
            sessions: allSessions,
            period_sessions: periodSessions,
            pending_authorization_sessions: allPendingSessions,
            catalog_items: catalogItems,
            active_wots: activeWots,
          });
        } catch (err: any) {
          console.error("GET /api/inventory/sto error:", err);
          res.status(500).json({ error: err?.message || "Failed to load STO data" });
        }
      },
    );

    // Submit or Resubmit On-Demand Stock Opname Form (Raw Materials + WOT-Linked WIP)
    stockOpnameRouter.post(
      "/api/inventory/sto",
      requireRole(["WAREHOUSE", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          const {
            sto_id,
            opname_date,
            notes,
            reference_note,
            items = [],
          } = req.body;

          const userEmail = getActor(req);
          const nowIso = new Date().toISOString();
          const targetDate =
            opname_date && /^\d{4}-\d{2}-\d{2}/.test(String(opname_date))
              ? String(opname_date).slice(0, 10)
              : nowIso.slice(0, 10);
          const derivedPeriodKey = targetDate.slice(0, 7);

          if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
              error: "Please add at least one Raw Material or WOT WIP item row to the Stock Opname form.",
            });
          }

          let existingSession: any = null;
          if (sto_id) {
            existingSession = db.prepare("SELECT * FROM sto_sessions WHERE id = ?").get(sto_id);
            if (!existingSession) {
              return res.status(404).json({ error: "Stock Opname document not found." });
            }
            const canonical = normalizeStoStatus(existingSession.status);
            if (canonical === "AUTHORIZED") {
              return res.status(400).json({
                error: `Stock Opname ${existingSession.sto_number} is already authorized and cannot be modified.`,
              });
            }
            if (canonical === "PENDING_FINANCE") {
              return res.status(400).json({
                error: `Stock Opname ${existingSession.sto_number} is awaiting Finance authorization. Return it for revision first before editing.`,
              });
            }
          }

          // Catalog lookup & strict Finished Goods exclusion
          const catalogRows = db
            .prepare(`
              SELECT
                i.id as item_id,
                i.item_code,
                i.name as item_name,
                i.type as item_type,
                i.category,
                i.uom,
                COALESCE(
                  (SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0),
                  NULLIF(i.unit_price, 0),
                  NULLIF(i.selling_price, 0),
                  0
                ) as unit_price,
                COALESCE(inv.free_stock, 0) as erp_free_stock,
                COALESCE(inv.allocated_stock, COALESCE(inv.reserved_qty, 0)) as allocated_stock,
                COALESCE(NULLIF(inv.physical_qty, 0), COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0)) as erp_physical_qty
              FROM items i
              LEFT JOIN inventory inv ON i.id = inv.item_id
              WHERE i.deleted_at IS NULL
            `)
            .all() as any[];
          const catMap = new Map(catalogRows.map((c) => [c.item_id, c]));

          const activeWots = loadActiveWotWipCatalog();
          const wotMap = new Map(activeWots.map((w) => [String(w.wot_id), w]));

          const sessionId = existingSession?.id || `STO-${crypto.randomUUID()}`;
          const dateCompact = targetDate.replace(/-/g, "");
          const stoNumber =
            existingSession?.sto_number ||
            `STO-${dateCompact}-${Math.floor(1000 + Math.random() * 9000)}`;

          let totalSkuCounted = 0;
          let discrepancyCount = 0;
          let netVarianceValue = 0;
          let totalGainValue = 0;
          let totalLossValue = 0;
          let rawRowsCount = 0;
          let wipRowsCount = 0;

          const preparedRows: any[] = [];
          for (const row of items) {
            const cat = catMap.get(row.item_id);
            if (!cat) {
              return res.status(400).json({
                error: `Material item '${row.item_code || row.item_id}' was not found in the master catalog.`,
              });
            }

            if (isExcludedFromSto(cat)) {
              return res.status(400).json({
                error: `Finished Goods and Machines (${cat.item_code}) are excluded from Stock Opname. Only Raw Materials and WIP on WOT are allowed.`,
              });
            }

            const lineType =
              String(row.line_type || "RAW_MATERIAL").toUpperCase() === "WIP_WOT"
                ? "WIP_WOT"
                : "RAW_MATERIAL";

            let wotId: string | null = null;
            let wotNumber: string | null = null;
            let projectId: string | null = null;
            let spkNumber: string | null = null;
            let benchmarkQty = 0;
            let erpFree = 0;
            let alloc = 0;

            if (lineType === "WIP_WOT") {
              const matchedWot = row.wot_id ? wotMap.get(String(row.wot_id)) : null;
              wotId = String(row.wot_id || matchedWot?.wot_id || "").trim() || null;
              wotNumber =
                String(row.wot_number || matchedWot?.wot_number || "").trim() || null;
              projectId =
                String(row.project_id || matchedWot?.project_id || "").trim() || null;
              spkNumber =
                String(row.spk_number || matchedWot?.spk_number || wotNumber || "").trim() || null;

              if (!wotId && !wotNumber) {
                return res.status(400).json({
                  error: `WIP material row for ${cat.item_code} must specify which WOT it is recorded on.`,
                });
              }

              const wotMat = matchedWot?.materials?.find((m: any) => m.item_id === cat.item_id);
              benchmarkQty =
                row.erp_physical_qty !== undefined && row.erp_physical_qty !== null
                  ? Number(row.erp_physical_qty)
                  : Number(wotMat?.expected_wip_qty ?? 0);
              wipRowsCount++;
            } else {
              benchmarkQty = Number(cat.erp_physical_qty || 0);
              erpFree = Number(cat.erp_free_stock || 0);
              alloc = Number(cat.allocated_stock || 0);
              rawRowsCount++;
            }

            const realPhys = Math.max(0, Number(row.real_physical_qty ?? benchmarkQty));
            const unitPrice = Number(cat.unit_price || row.unit_price || 0);
            const varQty = Math.round((realPhys - benchmarkQty) * 1000) / 1000;
            const varVal = Math.round(varQty * unitPrice * 100) / 100;

            totalSkuCounted++;
            if (Math.abs(varQty) > 0.0001) {
              discrepancyCount++;
              netVarianceValue += varVal;
              if (varVal > 0) totalGainValue += varVal;
              else if (varVal < 0) totalLossValue += Math.abs(varVal);
            }

            preparedRows.push({
              id: `STOI-${crypto.randomUUID()}`,
              sto_id: sessionId,
              line_type: lineType,
              wot_id: wotId,
              wot_number: wotNumber,
              project_id: projectId,
              spk_number: spkNumber,
              item_id: cat.item_id,
              item_code: cat.item_code,
              item_name: cat.item_name,
              item_type: cat.item_type || "RAW",
              category: cat.category || cat.item_type || "RAW",
              uom: cat.uom || "PCS",
              unit_price: unitPrice,
              erp_physical_qty: benchmarkQty,
              erp_free_stock: erpFree,
              allocated_stock: alloc,
              real_physical_qty: realPhys,
              variance_qty: varQty,
              variance_value: varVal,
              notes: String(row.notes || "").trim(),
            });
          }

          netVarianceValue = Math.round(netVarianceValue * 100) / 100;
          totalGainValue = Math.round(totalGainValue * 100) / 100;
          totalLossValue = Math.round(totalLossValue * 100) / 100;
          const scopeType =
            rawRowsCount > 0 && wipRowsCount > 0
              ? "MIXED"
              : wipRowsCount > 0
                ? "WIP_ONLY"
                : "RAW_ONLY";

          db.transaction(() => {
            if (existingSession) {
              db.prepare(`
                UPDATE sto_sessions
                SET period_key = ?,
                    opname_date = ?,
                    status = 'DRAFTED',
                    scope_type = ?,
                    total_sku_counted = ?,
                    discrepancy_sku_count = ?,
                    net_variance_value = ?,
                    total_gain_value = ?,
                    total_loss_value = ?,
                    notes = ?,
                    reference_note = ?,
                    warehouse_authorized_by = NULL,
                    warehouse_authorized_at = NULL,
                    warehouse_authorized_doc = NULL,
                    spv_authorized_by = NULL,
                    spv_authorized_at = NULL,
                    rejection_reason = NULL,
                    revision_note = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
              `).run(
                derivedPeriodKey,
                targetDate,
                scopeType,
                totalSkuCounted,
                discrepancyCount,
                netVarianceValue,
                totalGainValue,
                totalLossValue,
                notes || null,
                reference_note || null,
                sessionId,
              );
              db.prepare("DELETE FROM sto_session_items WHERE sto_id = ?").run(sessionId);
            } else {
              db.prepare(`
                INSERT INTO sto_sessions (
                  id, sto_number, period_key, opname_date, status, scope_type,
                  total_sku_counted, discrepancy_sku_count, net_variance_value,
                  total_gain_value, total_loss_value, notes, reference_note,
                  created_by, created_at
                ) VALUES (?, ?, ?, ?, 'DRAFTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(
                sessionId,
                stoNumber,
                derivedPeriodKey,
                targetDate,
                scopeType,
                totalSkuCounted,
                discrepancyCount,
                netVarianceValue,
                totalGainValue,
                totalLossValue,
                notes || null,
                reference_note || null,
                userEmail,
                nowIso,
              );
            }

            const insertItem = db.prepare(`
              INSERT INTO sto_session_items (
                id, sto_id, line_type, wot_id, wot_number, project_id, spk_number,
                item_id, item_code, item_name, item_type, category, uom,
                unit_price, erp_physical_qty, erp_free_stock, allocated_stock,
                real_physical_qty, variance_qty, variance_value, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            for (const r of preparedRows) {
              insertItem.run(
                r.id,
                r.sto_id,
                r.line_type,
                r.wot_id,
                r.wot_number,
                r.project_id,
                r.spk_number,
                r.item_id,
                r.item_code,
                r.item_name,
                r.item_type,
                r.category,
                r.uom,
                r.unit_price,
                r.erp_physical_qty,
                r.erp_free_stock,
                r.allocated_stock,
                r.real_physical_qty,
                r.variance_qty,
                r.variance_value,
                r.notes || null,
              );
            }
          })();

          logAudit(
            userEmail,
            existingSession ? "STO_RESUBMITTED" : "STO_FORM_SUBMITTED",
            "INVENTORY",
            sessionId,
            `Submitted Stock Opname ${stoNumber} (${targetDate}): ${rawRowsCount} Raw + ${wipRowsCount} WOT WIP rows, net variance Rp ${netVarianceValue}`,
          );

          res.json({
            success: true,
            sto_id: sessionId,
            sto_number: stoNumber,
            status: "DRAFTED",
            scope_type: scopeType,
            total_sku_counted: totalSkuCounted,
            discrepancy_sku_count: discrepancyCount,
            net_variance_value: netVarianceValue,
          });
        } catch (err: any) {
          console.error("POST /api/inventory/sto error:", err);
          res.status(500).json({ error: err?.message || "Failed to submit Stock Opname form" });
        }
      },
    );

    // Stage 1: Warehouse Supervisor / Manager Daily PIN Authorization -> Transitions to PENDING_FINANCE
    stockOpnameRouter.post(
      ["/api/inventory/sto/:id/authorize-spv", "/api/inventory/sto/:id/warehouse-approve"],
      requireRole(["WAREHOUSE", "LOGISTICS", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          const authReq = req as AuthenticatedRequest;
          const roleUpper = String(authReq.userRole || "").toUpperCase();
          const levelUpper = String(authReq.userLevel || "STAFF").toUpperCase();
          const isExec =
            EXECUTIVE_ROLES.includes(roleUpper) ||
            ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN"].includes(roleUpper) ||
            levelUpper === "SUPER_ADMIN";

          if (!isExec && !["SUPERVISOR", "MANAGER"].includes(levelUpper)) {
            return res.status(403).json({
              error:
                "Only Warehouse Supervisors, Warehouse Managers, or Executives (FC/BOD) can authorize Stock Opname submissions.",
            });
          }

          const { pin } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid Daily Authorization PIN." });
          }

          const session = db
            .prepare("SELECT * FROM sto_sessions WHERE id = ?")
            .get(req.params.id) as any;

          if (!session) {
            return res.status(404).json({ error: "Stock Opname document not found." });
          }

          const canonical = normalizeStoStatus(session.status);
          if (canonical !== "DRAFTED" && canonical !== "REVISION") {
            return res.status(400).json({
              error: `Cannot perform Stage 1 SPV authorization on ${session.sto_number} in status '${session.status}'.`,
            });
          }

          // Four-eyes rule: creator cannot self-authorize with Daily PIN unless FC/BOD/Executive override
          if (
            !isExec &&
            session.created_by &&
            String(session.created_by).trim().toLowerCase() === String(userEmail).trim().toLowerCase()
          ) {
            return res.status(403).json({
              error:
                "Four-Eyes Governance: The staff member who submitted this Stock Opname cannot self-authorize it. A different Warehouse Supervisor/Manager or FC/BOD must authorize.",
            });
          }

          const nowIso = new Date().toISOString();
          const authDoc = `WH-STO-SPV-AUTH by ${userEmail} (${roleUpper}/${levelUpper}) at ${nowIso}`;
          const targetPeriod = session.period_key || String(session.opname_date || nowIso).slice(0, 7);

          db.transaction(() => {
            db.prepare(`
              UPDATE sto_sessions
              SET status = 'PENDING_FINANCE',
                  warehouse_authorized_by = ?,
                  warehouse_authorized_at = ?,
                  warehouse_authorized_doc = ?,
                  spv_authorized_by = ?,
                  spv_authorized_at = ?,
                  submitted_by = ?,
                  submitted_at = ?,
                  rejection_reason = NULL,
                  revision_note = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ?
            `).run(userEmail, nowIso, authDoc, userEmail, nowIso, userEmail, nowIso, session.id);

            ensurePeriodClosingChecklist(db, targetPeriod);
            db.prepare(`
              UPDATE closing_required_items
              SET status = 'SUBMITTED',
                  payload_json = ?,
                  submitted_by = ?,
                  submitted_at = ?,
                  rejection_reason = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE period_key = ? AND item_code = 'REQ_STOCK_OPNAME_BA' AND status != 'VERIFIED'
            `).run(
              JSON.stringify({
                opname_date: session.opname_date || nowIso.slice(0, 10),
                sku_counted: session.total_sku_counted,
                variance_value: session.net_variance_value,
                sto_number: session.sto_number,
                warehouse_authorized_by: userEmail,
                opname_notes:
                  session.notes ||
                  `STO ${session.sto_number} (${session.discrepancy_sku_count} variances) approved by SPV @${userEmail}`,
              }),
              userEmail,
              nowIso,
              targetPeriod,
            );
          })();

          logAudit(
            userEmail,
            "STO_SPV_AUTHORIZED",
            "INVENTORY",
            session.id,
            `Warehouse SPV/Manager authorized STO ${session.sto_number} via Daily PIN -> forwarded to Finance (PENDING_FINANCE)`,
          );

          res.json({
            success: true,
            sto_id: session.id,
            sto_number: session.sto_number,
            status: "PENDING_FINANCE",
            spv_authorized_by: userEmail,
            spv_authorized_at: nowIso,
          });
        } catch (err: any) {
          console.error("POST /api/inventory/sto/:id/authorize-spv error:", err);
          res.status(500).json({ error: err?.message || "Failed to authorize Stock Opname" });
        }
      },
    );

    // Return Stock Opname Document for Revision (from SPV/Manager or Finance)
    stockOpnameRouter.post(
      ["/api/inventory/sto/:id/revise", "/api/inventory/sto/:id/warehouse-reopen"],
      requireRole(["WAREHOUSE", "LOGISTICS", "FINANCE", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          const authReq = req as AuthenticatedRequest;
          const roleUpper = String(authReq.userRole || "").toUpperCase();
          const levelUpper = String(authReq.userLevel || "STAFF").toUpperCase();
          const isExecOrFin =
            EXECUTIVE_ROLES.includes(roleUpper) ||
            ["FINANCE", "FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN"].includes(roleUpper) ||
            levelUpper === "SUPER_ADMIN";

          if (!isExecOrFin && !["SUPERVISOR", "MANAGER"].includes(levelUpper)) {
            return res.status(403).json({
              error:
                "Only Warehouse Supervisors/Managers, Finance, or Executives can return a Stock Opname for revision.",
            });
          }

          const userEmail = getActor(req);
          const session = db
            .prepare("SELECT * FROM sto_sessions WHERE id = ?")
            .get(req.params.id) as any;

          if (!session) {
            return res.status(404).json({ error: "Stock Opname document not found." });
          }

          if (session.status === "AUTHORIZED") {
            return res.status(400).json({
              error: `Stock Opname ${session.sto_number} is already authorized and posted to General Ledger.`,
            });
          }

          const cleanNote = String(
            req.body?.revision_note ||
              req.body?.rejection_reason ||
              req.body?.note ||
              "Returned to Warehouse Staff for physical recount and revision.",
          ).trim();
          const nowIso = new Date().toISOString();

          db.transaction(() => {
            db.prepare(`
              UPDATE sto_sessions
              SET status = 'REVISION',
                  revision_note = ?,
                  rejection_reason = ?,
                  revised_by = ?,
                  revised_at = ?,
                  warehouse_authorized_by = NULL,
                  warehouse_authorized_at = NULL,
                  warehouse_authorized_doc = NULL,
                  spv_authorized_by = NULL,
                  spv_authorized_at = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status != 'AUTHORIZED'
            `).run(cleanNote, cleanNote, userEmail, nowIso, session.id);
          })();

          logAudit(
            userEmail,
            "STO_RETURNED_FOR_REVISION",
            "INVENTORY",
            session.id,
            `Returned STO ${session.sto_number} for revision: ${cleanNote}`,
          );

          res.json({
            success: true,
            sto_id: session.id,
            sto_number: session.sto_number,
            status: "REVISION",
            revision_note: cleanNote,
            revised_by: userEmail,
            revised_at: nowIso,
          });
        } catch (err: any) {
          console.error("POST /api/inventory/sto/:id/revise error:", err);
          res.status(500).json({ error: err?.message || "Failed to return Stock Opname for revision" });
        }
      },
    );

    // Stage 2: Finance / FC Final Authorization with Daily PIN (Adjusts Stock + Posts 1104 Raw & 1105 WIP GL Variance)
    stockOpnameRouter.post(
      "/api/inventory/sto/:id/authorize",
      requireRole(["FINANCE", "FC", "BOD", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          const authReq = req as AuthenticatedRequest;
          const roleUpper = String(authReq.userRole || "").toUpperCase();
          const levelUpper = String(authReq.userLevel || "STAFF").toUpperCase();
          const isExecOverride =
            ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN"].includes(roleUpper) ||
            levelUpper === "SUPER_ADMIN";

          const { action = "AUTHORIZE", pin, rejection_reason, revision_note } = req.body;
          const userEmail = getActor(req);

          if (!pin || !isValidDailyAuthKey(userEmail, pin)) {
            return res.status(400).json({ error: "Invalid Daily Authorization PIN." });
          }

          const session = db
            .prepare("SELECT * FROM sto_sessions WHERE id = ?")
            .get(req.params.id) as any;
          if (!session) {
            return res.status(404).json({ error: "Stock Opname document not found." });
          }
          if (session.status === "AUTHORIZED") {
            return res.status(400).json({
              error: `Stock Opname ${session.sto_number} is already authorized.`,
            });
          }

          const canonical = normalizeStoStatus(session.status);
          const nowIso = new Date().toISOString();

          if (String(action).toUpperCase() === "REJECT" || String(action).toUpperCase() === "REVISE") {
            const cleanReason = String(
              revision_note || rejection_reason || "Returned by Finance for physical recount.",
            ).trim();
            db.transaction(() => {
              db.prepare(`
                UPDATE sto_sessions
                SET status = 'REVISION',
                    rejection_reason = ?,
                    revision_note = ?,
                    revised_by = ?,
                    revised_at = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
              `).run(cleanReason, cleanReason, userEmail, nowIso, session.id);
            })();

            logAudit(
              userEmail,
              "STO_RETURNED_BY_FINANCE",
              "INVENTORY",
              session.id,
              `Finance returned STO ${session.sto_number} for revision: ${cleanReason}`,
            );

            return res.json({ success: true, status: "REVISION", revision_note: cleanReason });
          }

          if (canonical !== "PENDING_FINANCE" && !isExecOverride) {
            return res.status(400).json({
              error: `Stock Opname ${session.sto_number} requires Stage 1 Warehouse SPV/Manager PIN approval before Finance authorization.`,
            });
          }

          const entryDateIso = session.opname_date
            ? `${String(session.opname_date).slice(0, 10)}T12:00:00.000Z`
            : nowIso;

          assertAccountingPeriodOpen(db, entryDateIso, {
            allowSoftLockAdjustment: true,
            referenceType: "MANUAL_ADJUSTMENT",
          });

          const sessionItems = db
            .prepare("SELECT * FROM sto_session_items WHERE sto_id = ?")
            .all(session.id) as any[];

          let rmGain = 0;
          let rmLoss = 0;
          let wipGain = 0;
          let wipLoss = 0;
          let adjustedCount = 0;
          let journalNumber: string | null = null;
          const targetPeriod = session.period_key || String(session.opname_date || nowIso).slice(0, 7);

          db.transaction(() => {
            const updSto = db.prepare(`
              UPDATE sto_sessions
              SET status = 'AUTHORIZED',
                  spv_authorized_by = COALESCE(spv_authorized_by, warehouse_authorized_by, ?),
                  spv_authorized_at = COALESCE(spv_authorized_at, warehouse_authorized_at, ?),
                  authorized_by = ?,
                  authorized_at = ?,
                  updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND status != 'AUTHORIZED'
            `).run(userEmail, nowIso, userEmail, nowIso, session.id);

            if (updSto.changes === 0) {
              throw new Error("Stock Opname session was already authorized.");
            }

            const updInv = db.prepare(`
              INSERT INTO inventory (item_id, physical_qty, free_stock, allocated_stock, available_qty)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(item_id) DO UPDATE SET
                physical_qty = excluded.physical_qty,
                free_stock = excluded.free_stock,
                available_qty = excluded.available_qty
            `);
            const updItemMaster = db.prepare("UPDATE items SET stock_quantity = ? WHERE id = ?");
            const insMov = db.prepare(`
              INSERT INTO stock_movements (
                id, item_id, type, qty, reference_id, recorded_by, created_at,
                from_location_id, to_location_id, reason_code
              ) VALUES (?, ?, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?)
            `);
            const stoStorageLocId = resolveLocationId(db, ["LOC-MAIN-STORAGE", "MAIN"]);
            const stoWipLocId = resolveLocationId(db, ["LOC-MAIN-WIP", "LOC-MAIN-STORAGE", "MAIN"]);

            for (const item of sessionItems) {
              const varQty = Number(item.variance_qty || 0);
              const varVal = Number(item.variance_value || 0);
              const lineType = String(item.line_type || "RAW_MATERIAL").toUpperCase();

              if (Math.abs(varQty) <= 0.0001) continue;

              if (lineType === "WIP_WOT") {
                // WIP on WOT variance: record movement reference with WOT tag & post to 1105 WIP Inventory
                const movId = `MOV-WIP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
                const refTag = item.wot_number
                  ? `${session.sto_number} [WOT: ${item.wot_number}]`
                  : session.sto_number;
                insMov.run(
                  movId,
                  item.item_id,
                  varQty,
                  refTag,
                  userEmail,
                  nowIso,
                  varQty < 0 ? stoWipLocId : null,
                  varQty > 0 ? stoWipLocId : null,
                  "STO_WIP_ADJUSTMENT",
                );
                adjustedCount++;

                if (varVal > 0) wipGain += varVal;
                else if (varVal < 0) wipLoss += Math.abs(varVal);
              } else {
                // Warehouse Raw Material / Non-FG stock: update physical warehouse balance & post to 1104 Raw Material Inventory
                const realPhys = Math.max(0, Number(item.real_physical_qty || 0));
                const alloc = Math.max(0, Number(item.allocated_stock || 0));
                const newFree = Math.max(0, Math.round((realPhys - alloc) * 1000) / 1000);

                updInv.run(item.item_id, realPhys, newFree, alloc, newFree);
                updItemMaster.run(newFree, item.item_id);
                adjustLocationStockDelta(db, {
                  itemId: item.item_id,
                  preferredLocationId: stoStorageLocId,
                  fallbackLocationIds: ["LOC-MAIN-STORAGE", "MAIN"],
                  delta: varQty,
                });

                const movId = `MOV-STO-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
                insMov.run(
                  movId,
                  item.item_id,
                  varQty,
                  session.sto_number,
                  userEmail,
                  nowIso,
                  varQty < 0 ? stoStorageLocId : null,
                  varQty > 0 ? stoStorageLocId : null,
                  "STO_ADJUSTMENT",
                );
                adjustedCount++;

                if (varVal > 0) rmGain += varVal;
                else if (varVal < 0) rmLoss += Math.abs(varVal);
              }
            }

            journalNumber = postStoVarianceJournal(db, {
              sto_id: session.id,
              sto_number: session.sto_number,
              rm_gain: rmGain,
              rm_loss: rmLoss,
              wip_gain: wipGain,
              wip_loss: wipLoss,
              entry_date: entryDateIso,
              user: userEmail,
            });

            if (journalNumber) {
              db.prepare("UPDATE sto_sessions SET journal_entry_number = ? WHERE id = ?").run(
                journalNumber,
                session.id,
              );
            }

            ensurePeriodClosingChecklist(db, targetPeriod);
            db.prepare(`
              UPDATE closing_required_items
              SET status = 'VERIFIED',
                  payload_json = ?,
                  submitted_by = COALESCE(submitted_by, ?),
                  submitted_at = COALESCE(submitted_at, ?),
                  verified_by = ?,
                  verified_at = ?,
                  rejection_reason = NULL,
                  updated_at = CURRENT_TIMESTAMP
              WHERE period_key = ? AND item_code = 'REQ_STOCK_OPNAME_BA'
            `).run(
              JSON.stringify({
                opname_date: session.opname_date,
                sku_counted: session.total_sku_counted,
                variance_value: session.net_variance_value,
                sto_number: session.sto_number,
                journal_entry_number: journalNumber || "ZERO_VARIANCE",
                opname_notes:
                  session.notes ||
                  `STO ${session.sto_number} authorized by ${userEmail} (${adjustedCount} rows adjusted)`,
              }),
              session.spv_authorized_by || session.warehouse_authorized_by || session.created_by || "WAREHOUSE",
              session.spv_authorized_at || session.created_at || nowIso,
              userEmail,
              nowIso,
              targetPeriod,
            );
          })();

          cacheService.invalidateNamespace("items");

          logAudit(
            userEmail,
            "STO_AUTHORIZED",
            "INVENTORY",
            session.id,
            `Finance authorized STO ${session.sto_number}: ${adjustedCount} items adjusted (RM + WIP), GL ${journalNumber || "No Variance"}`,
          );

          res.json({
            success: true,
            status: "AUTHORIZED",
            sto_number: session.sto_number,
            adjusted_sku_count: adjustedCount,
            journal_entry_number: journalNumber,
          });
        } catch (err: any) {
          console.error("POST /api/inventory/sto/:id/authorize error:", err);
          const msg = err?.message || "Failed to authorize Stock Opname session";
          res.status(msg.includes("PERIOD") ? 400 : 500).json({ error: msg });
        }
      },
    );

