import { Router } from "express";
import db from "../db/database.ts";
import { requireRole, getActor, type AuthenticatedRequest, EXECUTIVE_ROLES } from "../middleware/auth.ts";
import { validateBody } from "../middleware/validate.ts";
import { StockAdjustmentSchema, StockTransferSchema } from "../schemas/index.ts";
import { inventoryService } from "../services/inventoryService.ts";
import { cacheService } from "../services/cacheService.ts";
import { outboxService } from "../services/outboxService.ts";
import { logAudit } from "../utils/audit.ts";
import { syncCollectionToFirestore } from "../db/firebaseSync.ts";
import { postJournalEntry, postStoVarianceJournal, assertAccountingPeriodOpen } from "../utils/accountingBridge.ts";
import { isValidDailyAuthKey } from "../utils/auth.ts";
import { resolvePeriodKey, ensurePeriodClosingChecklist } from "../utils/closingEngine.ts";
import {
  getNextCategorySequence,
  generateSmartSku,
} from "../utils/autoCoding.ts";
import { WarehouseDomainError } from "../services/warehouse/locationService.ts";
import {
  resolveLocationId,
  adjustLocationStockDelta,
} from "../services/warehouse/ledgerLocationService.ts";
import crypto from "crypto";

export const inventoryRouter = Router();

    // Direct manual stock adjustments are deprecated in favor of Lean Stock Taking Opname (STO)
    inventoryRouter.post(
      ["/api/inventory/adjust", "/api/inventory/adjustments"],
      requireRole(["WAREHOUSE", "FC", "ADMIN", "SUPERADMIN"]),
      (_req, res) => {
        return res.status(400).json({
          error:
            "Penyesuaian stok manual langsung telah dinonaktifkan untuk mencegah duplikasi. Gunakan fitur 'Stock Taking Opname (STO)' agar selisih fisik vs ERP tercatat dan diotorisasi Finance.",
        });
      }
    );

    // Dedicated Secure Stock Transfer API with Zod Schema Validation & Outbox
    inventoryRouter.post(
      ["/api/inventory/transfer", "/api/inventory/transfers"],
      requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN", "SUPERADMIN"]),
      validateBody(StockTransferSchema),
      async (req: AuthenticatedRequest, res) => {
        try {
          const userEmail = getActor(req);
          const actor = {
            id: req.userId || userEmail,
            username: userEmail,
            role: req.userRole || req.user?.role || "",
          };
          const result = await inventoryService.transferStock(req.body, actor);
          logAudit(
            userEmail,
            "STOCK_TRANSFER",
            "INVENTORY",
            req.body.item_id,
            `Stock transferred for ${result.item_name}: ${result.qty} units from ${result.from_location_id} to ${result.to_location_id}`
          );
          res.json({ success: true, data: result });
        } catch (err: any) {
          if (err instanceof WarehouseDomainError) {
            return res.status(err.status).json({ error: err.message, code: err.code });
          }
          res.status(400).json({ error: err.message || "Failed to transfer stock" });
        }
      }
    );

    inventoryRouter.get(
      "/api/inventory/movements",
      requireRole(["WAREHOUSE", "QA_QC", "PURCHASING", "PPIC", "PRODUCTION", "ENGINEERING", "FINANCE", "SALES", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const limit = parseInt(req.query.limit as string) || 100;
          const offset = parseInt(req.query.offset as string) || 0;
          const movements = db
            .prepare(
              `
        SELECT m.*, i.item_code, i.name as item_name, i.uom, p.name as project_name,
               po.po_number, po.supplier_name, pr_info.pr_numbers
        FROM stock_movements m
        JOIN items i ON m.item_id = i.id
        LEFT JOIN projects p ON m.project_id = p.id
        LEFT JOIN grns g ON (m.reference_id = g.id AND m.type = 'GRN')
        LEFT JOIN purchase_orders po ON g.po_id = po.id
        LEFT JOIN (
          SELECT pri.po_id, GROUP_CONCAT(DISTINCT pr.pr_number) as pr_numbers
          FROM pr_items pri
          JOIN purchase_requests pr ON pri.pr_id = pr.id
          GROUP BY pri.po_id
        ) pr_info ON po.id = pr_info.po_id
        ORDER BY m.created_at DESC
        LIMIT ? OFFSET ?
      `,
            )
            .all(limit, offset);

          const totalCount = db
            .prepare("SELECT COUNT(*) as count FROM stock_movements")
            .get() as any;

          res.json({ movements, total: totalCount.count });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to fetch movements" });
        }
      },
    );

    inventoryRouter.get(["/api/items", "/api/inventory/items"], (req, res) => {
      try {
        const page = parseInt(req.query.page as string) || 0;
        const limit = parseInt(req.query.limit as string) || 0;
        const search = req.query.search ? `%${req.query.search}%` : null;
        const type = req.query.type as string;

        const isDefaultList = !search && (!type || type === "ALL") && (!limit || limit >= 500);
        const cacheKey = "items:default_list";

        if (isDefaultList) {
          const cached = cacheService.get<any[]>(cacheKey);
          if (cached) return res.json(cached);
        }

        let queryStr = `
          SELECT i.*, 
                 COALESCE(inv.free_stock, 0) as free_stock, 
                 COALESCE(inv.allocated_stock, 0) as allocated_stock,
                 COALESCE((SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0), i.unit_price, 0) as ssot_unit_price
          FROM items i
          LEFT JOIN inventory inv ON i.id = inv.item_id
          WHERE i.deleted_at IS NULL
        `;

        const params: any[] = [];
        if (search) {
          queryStr += ` AND (i.item_code LIKE ? OR i.name LIKE ? OR i.spec LIKE ? OR i.machine_category LIKE ?)`;
          params.push(search, search, search, search);
        }
        if (type) {
          queryStr += ` AND i.type = ?`;
          params.push(type);
        }

        queryStr += ` ORDER BY i.item_code ASC`;

        if (limit > 0) {
          const offset = page > 0 ? (page - 1) * limit : 0;
          queryStr += ` LIMIT ? OFFSET ?`;
          params.push(limit, offset);
        }

        const items = db.prepare(queryStr).all(...params);

        if (isDefaultList) {
          cacheService.set(cacheKey, items, 180, "items");
        }

        res.json(items);
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to fetch items" });
      }
    });

    // Get single item by code or ID
    inventoryRouter.get("/api/items/code/:code", (req, res) => {
      try {
        const rawCode = (req.params.code || "").trim();
        const item = db
          .prepare(`
            SELECT i.*, 
                   COALESCE(inv.free_stock, 0) as free_stock, 
                   COALESCE(inv.allocated_stock, 0) as allocated_stock,
                   COALESCE((SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0), i.unit_price, 0) as ssot_unit_price
            FROM items i
            LEFT JOIN inventory inv ON i.id = inv.item_id
            WHERE (UPPER(TRIM(i.item_code)) = UPPER(TRIM(?)) OR i.id = ?)
              AND i.deleted_at IS NULL
          `)
          .get(rawCode, rawCode);
        if (!item) return res.status(404).json({ error: "Item not found" });
        res.json(item);
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Failed to fetch item" });
      }
    });

    // Search items by query
    inventoryRouter.get("/api/items/search", (req, res) => {
      try {
        const q = req.query.q as string;
        if (!q) return res.json([]);
        const searchTerm = `%${q}%`;
        const items = db
          .prepare(
            `
        SELECT i.*, 
               COALESCE(inv.free_stock, 0) as free_stock, 
               COALESCE(inv.allocated_stock, 0) as allocated_stock,
               COALESCE((SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0), i.unit_price, 0) as ssot_unit_price
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE i.deleted_at IS NULL
          AND (i.name LIKE ? OR i.item_code LIKE ? OR i.dimension LIKE ? OR i.spec LIKE ?)
        LIMIT 50
      `,
          )
          .all(searchTerm, searchTerm, searchTerm, searchTerm);
        res.json(items);
      } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Search failed" });
      }
    });

    // Create new item
    inventoryRouter.post(
      ["/api/items", "/api/inventory/items"],
      requireRole(["ENGINEERING", "PPIC", "PURCHASING", "WAREHOUSE", "PRODUCTION", "SALES", "FINANCE", "HR", "MAINTENANCE", "QA_QC", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req, res) => {
        try {
          const { 
            item_code, 
            name, 
            uom, 
            dimension, 
            spec, 
            type, 
            unit_price,
            selling_price,
            category,
            description,
            min_stock,
            max_stock,
            machine_category,
            capacity_per_hour,
            operational_status,
            assigned_operator,
            serial_number,
            manufacturer,
            machine_specifications,
            item_type,
            bypass_multi_station,
            is_published_shop,
            shop_image_url,
            shop_promo_price,
            shop_weight_kg,
            shop_badge,
            shop_featured,
            shop_availability_type,
            shop_lead_time_days,
            shop_moq,
            shop_specs,
            shop_gallery_urls
          } = req.body;

          const rawType = (type || "RAW").toString().trim().toUpperCase();
          let resolvedType = rawType;
          if (rawType === "FINISH_GOOD" || rawType === "FINISHED_GOOD") {
            resolvedType = "FINISHED";
          } else if (["CONSUMABLE", "GENERAL", "SPAREPART"].includes(rawType)) {
            resolvedType = "RAW";
          } else if (!["RAW", "WIP", "FINISHED", "TOOL", "MACHINE"].includes(rawType)) {
            resolvedType = "RAW";
          }

          const itemName = (name || "").toString().trim();
          const itemUom = (uom || "").toString().trim().toUpperCase();

          if (!itemName || !itemUom) {
            return res.status(400).json({
              error: "Item Name and Unit of Measure (UOM) are required.",
            });
          }

          const cleanOperator = assigned_operator ? String(assigned_operator).trim() : null;
          if (resolvedType === "MACHINE" && cleanOperator) {
            const conflictingMachine = db
              .prepare(
                "SELECT item_code, name FROM items WHERE (type = 'MACHINE' OR item_type = 'MACHINE') AND LOWER(TRIM(assigned_operator)) = LOWER(?) AND deleted_at IS NULL"
              )
              .get(cleanOperator) as any;
            if (conflictingMachine) {
              return res.status(400).json({
                error: `Operator "${cleanOperator}" is already assigned to active machine [${conflictingMachine.item_code}] ${conflictingMachine.name}. Only 1 operator per active machine is permitted.`,
              });
            }
          }

          // Authoritative Smart Auto-Coding per category with 3-digit sequence
          const allActiveItems = db
            .prepare("SELECT item_code, type, item_type, category FROM items WHERE deleted_at IS NULL")
            .all() as any[];

          let seq = getNextCategorySequence(rawType, allActiveItems);
          let code = generateSmartSku(rawType, itemName, seq);

          // Guarantee uniqueness against active items, incrementing sequence if needed
          while (true) {
            const existingActive = db
              .prepare("SELECT id, deleted_at FROM items WHERE item_code = ? COLLATE NOCASE")
              .get(code) as any;

            if (!existingActive) {
              break;
            }
            seq++;
            code = generateSmartSku(rawType, itemName, seq);
          }

          const itemId =
            "ITEM-" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).substr(2, 4).toUpperCase();

          const resolvedItemType = item_type || (resolvedType === "MACHINE" ? "MACHINE" : "MATERIAL");
          const resolvedCategory =
            category && category !== "General"
              ? category
              : rawType === "FINISH_GOOD" || resolvedType === "FINISHED"
              ? "Paving & Precast"
              : resolvedType === "MACHINE"
              ? "Machine Equipment"
              : ["CONSUMABLE", "SPAREPART", "TOOL", "GENERAL", "RAW"].includes(rawType)
              ? rawType
              : "General";
          const bypass = bypass_multi_station ? 1 : 0;
          const resolvedOpStatus =
            resolvedType === "MACHINE"
              ? cleanOperator
                ? "ACTIVE"
                : "INACTIVE"
              : operational_status || "AVAILABLE";
          const resolvedMachineStatus =
            resolvedType === "MACHINE"
              ? cleanOperator
                ? "ASSIGNED"
                : "AVAILABLE"
              : "AVAILABLE";

          const userRoleUpper = ((req as any).userRole || "").toString().trim().toUpperCase();
          const canSetPurchasePrice = ["PURCHASING", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"].includes(userRoleUpper);
          const effectiveUnitPrice =
            canSetPurchasePrice || resolvedType === "FINISHED"
              ? Number(unit_price) || 0
              : 0;

          db.transaction(() => {
            db.prepare(
              `INSERT INTO items (
                id, item_code, name, uom, dimension, spec, type, unit_price, selling_price,
                category, description, min_stock, max_stock, machine_category,
                capacity_per_hour, operational_status, machine_status, assigned_operator, serial_number, manufacturer,
                machine_specifications, item_type, bypass_multi_station,
                is_published_shop, shop_image_url, shop_promo_price, shop_weight_kg,
                shop_badge, shop_featured, shop_availability_type, shop_lead_time_days,
                shop_moq, shop_specs, shop_gallery_urls
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              itemId,
              code,
              itemName,
              itemUom,
              dimension || "",
              spec || "",
              resolvedType,
              effectiveUnitPrice,
              selling_price || effectiveUnitPrice || 0,
              resolvedCategory,
              description || "",
              min_stock || 0,
              max_stock || 0,
              machine_category || null,
              capacity_per_hour || null,
              resolvedOpStatus,
              resolvedMachineStatus,
              cleanOperator,
              serial_number || null,
              manufacturer || null,
              machine_specifications ? JSON.stringify(machine_specifications) : null,
              resolvedItemType,
              bypass,
              resolvedType === "FINISHED" || rawType === "FINISH_GOOD"
                ? is_published_shop !== undefined
                  ? is_published_shop
                    ? 1
                    : 0
                  : 1
                : 0,
              shop_image_url || null,
              shop_promo_price || 0,
              shop_weight_kg || 2.5,
              shop_badge || null,
              shop_featured ? 1 : 0,
              shop_availability_type || "AUTO",
              shop_lead_time_days || 3,
              shop_moq || 1,
              shop_specs || null,
              shop_gallery_urls ? (typeof shop_gallery_urls === "string" ? shop_gallery_urls : JSON.stringify(shop_gallery_urls)) : "[]"
            );

            db.prepare(
              `INSERT OR REPLACE INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock, min_stock, max_stock)
               VALUES (?, 0, 0, 0, 0, 0, ?, ?)`
            ).run(itemId, min_stock || 0, max_stock || 0);
          })();

          logAudit(
            getActor(req),
            "CREATE_ITEM",
            "ITEM",
            itemId,
            `Registered new SKU ${code} (${itemName})`
          );

          // Invalidate Master Data cache and enqueue outbox event
          cacheService.invalidateNamespace("items");
          outboxService.enqueue(
            db,
            "INVENTORY_ITEMS",
            itemId,
            "CREATE",
            { id: itemId, item_code: code, name: itemName, uom: itemUom, type: type || "RAW", created_at: new Date().toISOString() },
            "BOTH"
          );

          res.json({
            success: true,
            id: itemId,
            item_code: code,
            name: itemName,
            uom: itemUom,
            dimension: dimension || "",
            spec: spec || "",
            type: resolvedType,
            unit_price: effectiveUnitPrice,
            free_stock: 0,
            message: "Item created successfully",
          });
        } catch (error: any) {
          console.error("[Inventory API] Create item error:", error);
          res.status(400).json({ error: error?.message || "Failed to create item" });
        }
      },
    );

    // Update existing item
    inventoryRouter.put(
      ["/api/items/:id", "/api/inventory/items/:id"],
      requireRole(["ENGINEERING", "PPIC", "PURCHASING", "WAREHOUSE", "PRODUCTION", "SALES", "FINANCE", "HR", "MAINTENANCE", "QA_QC", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const {
            item_code,
            name,
            uom,
            dimension,
            spec,
            type,
            unit_price,
            machine_category,
            capacity_per_hour,
            operational_status,
            assigned_operator,
            serial_number,
            manufacturer,
            machine_specifications,
            item_type,
            bypass_multi_station
          } = req.body;

          const existing = db.prepare("SELECT * FROM items WHERE id = ?").get(id) as any;
          if (!existing) {
            return res.status(404).json({ error: "Item not found" });
          }

          const rawType = (type || existing.type || "RAW").toString().trim().toUpperCase();
          let resolvedType = rawType;
          if (rawType === "FINISH_GOOD" || rawType === "FINISHED_GOOD") {
            resolvedType = "FINISHED";
          } else if (["CONSUMABLE", "GENERAL", "SPAREPART"].includes(rawType)) {
            resolvedType = "RAW";
          } else if (!["RAW", "WIP", "FINISHED", "TOOL", "MACHINE"].includes(rawType)) {
            resolvedType = "RAW";
          }

          const isMachineRecord =
            resolvedType === "MACHINE" ||
            existing.item_type === "MACHINE" ||
            item_type === "MACHINE";

          const finalAssignedOperator =
            assigned_operator !== undefined
              ? String(assigned_operator || "").trim() || null
              : existing.assigned_operator || null;

          if (isMachineRecord && finalAssignedOperator) {
            const conflictingMachine = db
              .prepare(
                "SELECT item_code, name FROM items WHERE id != ? AND (type = 'MACHINE' OR item_type = 'MACHINE') AND LOWER(TRIM(assigned_operator)) = LOWER(?) AND deleted_at IS NULL"
              )
              .get(id, finalAssignedOperator) as any;
            if (conflictingMachine) {
              return res.status(400).json({
                error: `Operator "${finalAssignedOperator}" is already assigned to active machine [${conflictingMachine.item_code}] ${conflictingMachine.name}. Only 1 operator per active machine is permitted.`,
              });
            }
          }

          db.transaction(() => {
            const resolvedItemType = item_type || (resolvedType === "MACHINE" ? "MACHINE" : "MATERIAL");
            const resolvedBypass = bypass_multi_station !== undefined ? (bypass_multi_station ? 1 : 0) : (existing.bypass_multi_station || 0);

            let resolvedCode = (item_code || existing.item_code || "").toString().trim().toUpperCase();
            if (rawType === "FINISH_GOOD" || resolvedType === "FINISHED") {
              if (!resolvedCode.startsWith("FG - ") && !resolvedCode.startsWith("FG-")) {
                const stripped = resolvedCode.replace(/^FG\s*[-_:]?\s*/i, "").trim();
                resolvedCode = "FG - " + (stripped || name || existing.name);
              }
            } else if (resolvedType === "MACHINE") {
              if (!resolvedCode.startsWith("MC - ") && !resolvedCode.startsWith("MC-")) {
                const stripped = resolvedCode.replace(/^MC\s*[-_:]?\s*/i, "").trim();
                resolvedCode = "MC - " + (stripped || name || existing.name);
              }
            }

            // One-Gate Policy: Price on inventory items (except Finish Goods) is the exclusive authority of Purchasing
            const isFinishGood = rawType === "FINISH_GOOD" || resolvedType === "FINISHED" || (existing.item_code && (existing.item_code.startsWith("FG-") || existing.item_code.startsWith("FG - ")));
            const userRoleUpper = ((req as any).userRole || "").toUpperCase();
            const isPurchasingOrAdmin = ["PURCHASING", "ADMIN", "SUPER_ADMIN", "FC"].includes(userRoleUpper);
            const canEditPrice = isFinishGood || isPurchasingOrAdmin;
            const finalUnitPrice = canEditPrice && unit_price !== undefined ? Number(unit_price) : (existing.unit_price || 0);

            const resolvedOpStatus = isMachineRecord
              ? finalAssignedOperator
                ? "ACTIVE"
                : "INACTIVE"
              : operational_status || existing.operational_status || "AVAILABLE";

            const resolvedMachineStatus = isMachineRecord
              ? finalAssignedOperator
                ? "ASSIGNED"
                : "AVAILABLE"
              : existing.machine_status || "AVAILABLE";

            db.prepare(
              `UPDATE items SET
                item_code = ?,
                name = ?,
                uom = ?,
                dimension = ?,
                spec = ?,
                type = ?,
                unit_price = ?,
                machine_category = ?,
                capacity_per_hour = ?,
                operational_status = ?,
                machine_status = ?,
                assigned_operator = ?,
                serial_number = ?,
                manufacturer = ?,
                machine_specifications = ?,
                item_type = ?,
                bypass_multi_station = ?
              WHERE id = ?`
            ).run(
              item_code || existing.item_code,
              name || existing.name,
              uom || existing.uom,
              dimension !== undefined ? dimension : existing.dimension,
              spec !== undefined ? spec : existing.spec,
              resolvedType,
              finalUnitPrice,
              machine_category !== undefined ? machine_category : existing.machine_category,
              capacity_per_hour !== undefined ? (capacity_per_hour ? Number(capacity_per_hour) : null) : existing.capacity_per_hour,
              resolvedOpStatus,
              resolvedMachineStatus,
              finalAssignedOperator,
              serial_number !== undefined ? serial_number : existing.serial_number,
              manufacturer !== undefined ? manufacturer : existing.manufacturer,
              machine_specifications ? JSON.stringify(machine_specifications) : existing.machine_specifications,
              resolvedItemType,
              resolvedBypass,
              id
            );

            // Ensure inventory row exists
            db.prepare(
              `INSERT OR IGNORE INTO inventory (item_id, physical_qty, free_stock, allocated_stock, available_qty)
               VALUES (?, 0, 0, 0, 0)`
            ).run(id);
          })();

          logAudit(
            getActor(req),
            "UPDATE_ITEM",
            "ITEM",
            id,
            `Updated item ${item_code || existing.item_code} (${name || existing.name})`
          );

          cacheService.invalidateNamespace("items");
          try {
            const io = (global as any).io;
            if (io) {
              io.emit("shop:catalog_updated", {
                itemId: id,
                updatedAt: Date.now(),
                action: "ITEM_UPDATED",
              });
            }
          } catch {}
          res.json({ success: true, message: "Item updated successfully" });
        } catch (error: any) {
          console.error(error);
          res.status(500).json({ error: error?.message || "Failed to update item" });
        }
      }
    );

    // Soft-delete item (strictly blocked if historical stock_movements or active balances exist)
    inventoryRouter.delete(
      ["/api/items/:id", "/api/inventory/items/:id"],
      requireRole(["PURCHASING", "WAREHOUSE", "FC", "ADMIN"]),
      async (req: AuthenticatedRequest, res) => {
        try {
          const { id } = req.params;
          const actorEmail = getActor(req);
          const actor = {
            id: req.userId || actorEmail,
            username: actorEmail,
            role: req.userRole || req.user?.role || "",
          };
          const result = await inventoryService.softDeleteItem(id, actor);
          res.json({
            success: true,
            message: `Item ${result.item_code} soft-deleted successfully`,
          });
        } catch (error: any) {
          if (error instanceof WarehouseDomainError) {
            return res.status(error.status).json({ error: error.message, code: error.code });
          }
          console.error(error);
          res.status(500).json({ error: error?.message || "Failed to delete item" });
        }
      }
    );

    // Endpoint to sync ALL matrix prices across all active project BOMs
    inventoryRouter.post(
      "/api/inventory/sync-all-matrix-boms",
      requireRole(["PURCHASING", "ENGINEERING", "FC"]),
      (req, res) => {
        try {
          const itemsWithPrices = db.prepare(
            `SELECT i.id, COALESCE((SELECT MIN(unit_price) FROM item_supplier_prices WHERE item_id = i.id), i.unit_price, 0) as matrix_price
             FROM items i`
          ).all() as any[];

          let totalUpdatedBoms = 0;
          const stmtUpdateItems = db.prepare("UPDATE items SET unit_price = ? WHERE id = ?");
          const stmtBom = db.prepare(
            `UPDATE boms 
             SET unit_price = ? 
             WHERE item_id = ? 
             AND project_id IN (SELECT id FROM projects WHERE status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED'))`
          );
          const stmtTpl = db.prepare("UPDATE bom_template_items SET unit_price = ? WHERE item_id = ?");

          db.transaction(() => {
            for (const item of itemsWithPrices) {
              if (item.matrix_price > 0) {
                stmtUpdateItems.run(item.matrix_price, item.id);
                const resBom = stmtBom.run(item.matrix_price, item.id);
                stmtTpl.run(item.matrix_price, item.id);
                totalUpdatedBoms += resBom.changes;
              }
            }
          })();

          cacheService.invalidateNamespace("items");
          res.json({ success: true, updated_boms: totalUpdatedBoms });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to sync all matrix prices to BOMs" });
        }
      },
    );

    // Endpoint to sync a single item's matrix price to all active project BOMs
    inventoryRouter.post(
      "/api/inventory/items/:id/sync-bom",
      requireRole(["PURCHASING", "ENGINEERING", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const bestPriceRow = db.prepare(
            "SELECT MIN(unit_price) as min_p FROM item_supplier_prices WHERE item_id = ?"
          ).get(id) as any;
          const itemRow = db.prepare("SELECT unit_price FROM items WHERE id = ?").get(id) as any;
          const matrixPrice = bestPriceRow?.min_p ?? itemRow?.unit_price ?? 0;

          if (matrixPrice > 0) {
            db.prepare("UPDATE items SET unit_price = ? WHERE id = ?").run(matrixPrice, id);
            const resBom = db.prepare(
              `UPDATE boms SET unit_price = ? WHERE item_id = ? AND project_id IN (SELECT id FROM projects WHERE status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED'))`
            ).run(matrixPrice, id);
            db.prepare("UPDATE bom_template_items SET unit_price = ? WHERE item_id = ?").run(matrixPrice, id);
            cacheService.invalidateNamespace("items");
            return res.json({ success: true, matrix_price: matrixPrice, updated_boms: resBom.changes });
          }
          res.json({ success: true, matrix_price: 0, updated_boms: 0 });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to sync price with BOM" });
        }
      }
    );

    // One-Gate Purchasing: Direct Standard Unit Price update from Sourcing & Pricing
    inventoryRouter.put(
      "/api/inventory/items/:id/standard-price",
      requireRole(["PURCHASING", "FC", "ADMIN", "SUPER_ADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const { unit_price, remarks } = req.body;
          const email = getActor(req);

          const targetItem = db.prepare("SELECT * FROM items WHERE id = ?").get(id) as any;
          if (!targetItem) {
            return res.status(404).json({ error: "Item not found" });
          }
          const itType = (targetItem.type || "").toUpperCase();
          const itCode = (targetItem.item_code || "").trim().toUpperCase();
          const isFg = itType === "FINISHED" || itType === "FINISH_GOOD" || itType === "FINISH_GOODS" || itCode.startsWith("FG - ") || itCode.startsWith("FG-");
          if (isFg) {
            return res.status(400).json({
              error: `Finish Goods item [${targetItem.item_code}] cannot have its price set in Sourcing & Pricing. Finish Goods pricing is managed via Production Cost (COGS) and Sales Quotations.`,
            });
          }

          if (unit_price === undefined || isNaN(Number(unit_price)) || Number(unit_price) < 0) {
            return res.status(400).json({ error: "Valid unit price is required" });
          }

          const priceVal = Number(unit_price);
          const defaultSupp = db.prepare(
            "SELECT supplier_id FROM item_supplier_prices WHERE item_id = ? LIMIT 1"
          ).get(id) as any;
          let suppId = req.body.supplier_id || defaultSupp?.supplier_id;
          if (!suppId) {
            const anySupp = db.prepare("SELECT id FROM suppliers LIMIT 1").get() as any;
            suppId = anySupp?.id;
          }
          if (!suppId) {
            db.prepare(
              "INSERT OR IGNORE INTO suppliers (id, name, code, contact_person) VALUES ('SUP-INTERNAL', 'Internal / General Sourcing', 'INT-SRC', 'Purchasing Dept')"
            ).run();
            suppId = "SUP-INTERNAL";
          }

          db.transaction(() => {
            db.prepare("UPDATE items SET unit_price = ? WHERE id = ?").run(priceVal, id);
            db.prepare(
              `INSERT INTO item_price_history (id, item_id, supplier_id, unit_price, recorded_by)
               VALUES (?, ?, ?, ?, ?)`
            ).run("IPH-" + Math.random().toString(36).substr(2, 9), id, suppId, priceVal, `${email} (Manual Sourcing Standard Price)`);
            db.prepare(
              `UPDATE boms SET unit_price = ? WHERE item_id = ? AND project_id IN (SELECT id FROM projects WHERE status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED'))`
            ).run(priceVal, id);
            db.prepare("UPDATE bom_template_items SET unit_price = ? WHERE item_id = ?").run(priceVal, id);
          })();

          cacheService.invalidateNamespace("items");
          res.json({ success: true, unit_price: priceVal });
        } catch (error: any) {
          console.error(error);
          res.status(500).json({ error: error.message || "Failed to update standard unit price" });
        }
      }
    );

    // Endpoint to sync a specific project's BOM items with matrix prices (Batched Single-Query Optimization)
    inventoryRouter.post(
      "/api/projects/:id/boms/sync-matrix",
      requireRole(["ENGINEERING", "PURCHASING", "FC"]),
      (req, res) => {
        try {
          const projectId = req.params.id;
          const projectBoms = db.prepare(`
            SELECT b.id, b.item_id,
                   COALESCE(
                     (SELECT MIN(isp.unit_price) FROM item_supplier_prices isp WHERE isp.item_id = b.item_id),
                     i.unit_price,
                     0
                   ) as matrix_price
            FROM boms b
            LEFT JOIN items i ON b.item_id = i.id
            WHERE b.project_id = ?
          `).all(projectId) as any[];

          let updatedCount = 0;
          const stmtUpdate = db.prepare("UPDATE boms SET unit_price = ? WHERE id = ?");

          db.transaction(() => {
            for (const bom of projectBoms) {
              const matrixPrice = Number(bom.matrix_price) || 0;
              if (matrixPrice > 0) {
                stmtUpdate.run(matrixPrice, bom.id);
                updatedCount++;
              }
            }
          })();

          res.json({ success: true, updated_count: updatedCount });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to sync project BOM with matrix prices" });
        }
      },
    );

    inventoryRouter.get(
      "/api/inventory/supplier-prices",
      requireRole(["PURCHASING", "ENGINEERING", "PPIC", "QA_QC", "PRODUCTION", "WAREHOUSE", "FC", "SALES", "ADMIN"]),
      (req, res) => {
        try {
          const prices = db
            .prepare(
              `
        SELECT isp.*, s.name as supplier_name, s.code as supplier_code, i.item_code
        FROM item_supplier_prices isp
        LEFT JOIN suppliers s ON isp.supplier_id = s.id
        LEFT JOIN items i ON isp.item_id = i.id
        ORDER BY i.item_code ASC, COALESCE(isp.is_preferred, 0) DESC, isp.unit_price ASC
      `,
            )
            .all();
          res.json(prices);
        } catch (error) {
          console.error(error);
          res
            .status(500)
            .json({ error: "Failed to fetch all supplier prices" });
        }
      },
    );

    inventoryRouter.get(
      "/api/inventory/items/:id/supplier-prices",
      requireRole(["PURCHASING", "ENGINEERING", "PPIC", "QA_QC", "PRODUCTION", "WAREHOUSE", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const prices = db
            .prepare(
              `
        SELECT isp.*, s.name as supplier_name, s.code as supplier_code
        FROM item_supplier_prices isp
        JOIN suppliers s ON isp.supplier_id = s.id
        WHERE isp.item_id = ?
        ORDER BY COALESCE(isp.is_preferred, 0) DESC, isp.updated_at DESC
      `,
            )
            .all(id);
          res.json(prices);
        } catch (error) {
          console.error(error);
          res
            .status(500)
            .json({ error: "Failed to fetch item supplier prices" });
        }
      },
    );

    inventoryRouter.put(
      "/api/inventory/items/:id/supplier-prices",
      requireRole(["PURCHASING", "ADMIN", "SUPER_ADMIN", "FC", "GOD_MODE", "ENGINEERING", "WAREHOUSE"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const {
            supplier_id,
            unit_price,
            is_preferred,
            lead_time_days,
            moq,
            order_multiple,
            lot_sizing_policy,
            fixed_lot_qty,
            min_stock,
          } = req.body;
          const email = getActor(req);

          const targetItem = db.prepare("SELECT * FROM items WHERE id = ?").get(id) as any;
          if (!targetItem) {
            return res.status(404).json({ error: "Item not found" });
          }
          const itType = (targetItem.type || "").toUpperCase();
          const itCode = (targetItem.item_code || "").trim().toUpperCase();
          const isFg = itType === "FINISHED" || itType === "FINISH_GOOD" || itType === "FINISH_GOODS" || itCode.startsWith("FG - ") || itCode.startsWith("FG-");
          if (isFg) {
            return res.status(400).json({
              error: `Finish Goods item [${targetItem.item_code}] cannot have its price set in Sourcing & Pricing. Finish Goods pricing is managed via Production Cost (COGS) and Sales Quotations.`,
            });
          }

          if (!supplier_id || !unit_price) {
            return res
              .status(400)
              .json({ error: "Supplier ID and Unit Price are required" });
          }

          const preferredFlag = is_preferred === true || Number(is_preferred) === 1 ? 1 : 0;
          const cleanLt =
            lead_time_days !== undefined && lead_time_days !== null && Number(lead_time_days) > 0
              ? Math.min(180, Math.round(Number(lead_time_days)))
              : null;
          const cleanMoq =
            moq !== undefined && moq !== null && Number(moq) >= 1
              ? Math.max(1, Number(moq))
              : 1;
          const cleanMultiple =
            order_multiple !== undefined && order_multiple !== null && Number(order_multiple) >= 1
              ? Math.max(1, Number(order_multiple))
              : 1;
          const cleanPolicy = lot_sizing_policy
            ? String(lot_sizing_policy).trim().toUpperCase()
            : null;

          db.transaction(() => {
            if (preferredFlag === 1) {
              db.prepare(
                "UPDATE item_supplier_prices SET is_preferred = 0 WHERE item_id = ? AND supplier_id != ?",
              ).run(id, supplier_id);
            }

            // 1. Upsert into item_supplier_prices
            db.prepare(
              `
          INSERT INTO item_supplier_prices (
            item_id, supplier_id, unit_price, is_preferred, lead_time_days, moq, order_multiple, lot_sizing_policy, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(item_id, supplier_id) DO UPDATE SET
            unit_price = excluded.unit_price,
            is_preferred = CASE WHEN ? = 1 THEN 1 ELSE COALESCE(excluded.is_preferred, 0) END,
            lead_time_days = COALESCE(excluded.lead_time_days, item_supplier_prices.lead_time_days),
            moq = COALESCE(excluded.moq, item_supplier_prices.moq, 1),
            order_multiple = COALESCE(excluded.order_multiple, item_supplier_prices.order_multiple, 1),
            lot_sizing_policy = COALESCE(excluded.lot_sizing_policy, item_supplier_prices.lot_sizing_policy),
            updated_at = excluded.updated_at
        `,
            ).run(
              id,
              supplier_id,
              unit_price,
              preferredFlag,
              cleanLt,
              cleanMoq,
              cleanMultiple,
              cleanPolicy,
              preferredFlag,
            );

            // 2. Also log to history
            db.prepare(
              `
          INSERT INTO item_price_history (id, item_id, supplier_id, unit_price, recorded_by)
          VALUES (?, ?, ?, ?, ?)
        `,
            ).run(
              "IPH-" + Math.random().toString(36).substr(2, 9),
              id,
              supplier_id,
              unit_price,
              email,
            );

            // 3. Find lowest/best matrix unit price for this item
            const best = db
              .prepare(
                "SELECT MIN(unit_price) as min_p FROM item_supplier_prices WHERE item_id = ?",
              )
              .get(id) as any;
            const matrixPrice = best?.min_p ?? unit_price;

            // 4. Update the global price and optional lot-sizing/safety-stock defaults on items
            db.prepare("UPDATE items SET unit_price = ? WHERE id = ?").run(
              matrixPrice,
              id,
            );
            if (cleanPolicy) {
              db.prepare("UPDATE items SET lot_sizing_policy = ? WHERE id = ?").run(cleanPolicy, id);
            }
            if (order_multiple !== undefined && Number(order_multiple) >= 1) {
              db.prepare("UPDATE items SET order_multiple = ? WHERE id = ?").run(cleanMultiple, id);
            }
            if (fixed_lot_qty !== undefined && Number(fixed_lot_qty) >= 0) {
              db.prepare("UPDATE items SET fixed_lot_qty = ? WHERE id = ?").run(Number(fixed_lot_qty), id);
            }
            if (min_stock !== undefined && Number(min_stock) >= 0) {
              const cleanMin = Number(min_stock);
              db.prepare("UPDATE items SET min_stock = ? WHERE id = ?").run(cleanMin, id);
              db.prepare("UPDATE inventory SET min_stock = ? WHERE item_id = ?").run(cleanMin, id);
            }
            if (preferredFlag === 1) {
              if (cleanLt) {
                db.prepare("UPDATE items SET lead_time_days = ? WHERE id = ?").run(cleanLt, id);
              }
              db.prepare("UPDATE items SET moq = ? WHERE id = ?").run(cleanMoq, id);
            }

            // 5. Update BOMs of active projects with matrix price
            db.prepare(
              `
          UPDATE boms 
          SET unit_price = ? 
          WHERE item_id = ? 
          AND project_id IN (SELECT id FROM projects WHERE status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED'))
        `,
            ).run(matrixPrice, id);

            // 6. Update BOM templates with matrix price
            db.prepare(
              "UPDATE bom_template_items SET unit_price = ? WHERE item_id = ?",
            ).run(matrixPrice, id);
          })();

          cacheService.invalidateNamespace("items");
          res.json({ success: true });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to update supplier price" });
        }
      },
    );

    inventoryRouter.delete(
      "/api/inventory/items/:id/supplier-prices/:supplierId",
      requireRole(["PURCHASING", "ADMIN", "SUPER_ADMIN", "FC", "GOD_MODE", "ENGINEERING", "WAREHOUSE"]),
      (req, res) => {
        try {
          const { id, supplierId } = req.params;

          db.transaction(() => {
            db.prepare(
              `
          DELETE FROM item_supplier_prices 
          WHERE item_id = ? AND supplier_id = ?
        `,
            ).run(id, supplierId);

            // Re-evaluate lowest matrix price
            const best = db
              .prepare(
                "SELECT MIN(unit_price) as min_p FROM item_supplier_prices WHERE item_id = ?",
              )
              .get(id) as any;
            const newMatrixPrice = best?.min_p ?? 0;

            db.prepare("UPDATE items SET unit_price = ? WHERE id = ?").run(
              newMatrixPrice,
              id,
            );
          })();

          cacheService.invalidateNamespace("items");
          res.json({ success: true });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to delete supplier price" });
        }
      },
    );

    inventoryRouter.put(
      "/api/inventory/items/:id/price",
      requireRole(["PURCHASING"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const { unit_price, supplier_id } = req.body;
          const email = getActor(req);

          db.transaction(() => {
            db.prepare("UPDATE items SET unit_price = ? WHERE id = ?").run(
              unit_price,
              id,
            );

            // Sync with BOMs for non-finished projects
            db.prepare(
              `
          UPDATE boms 
          SET unit_price = ? 
          WHERE item_id = ? 
          AND project_id IN (SELECT id FROM projects WHERE status NOT IN ('FINISHED', 'CLOSED', 'CANCELLED'))
        `,
            ).run(unit_price, id);

            // Sync with BOM Templates
            db.prepare(
              "UPDATE bom_template_items SET unit_price = ? WHERE item_id = ?",
            ).run(unit_price, id);

            if (supplier_id) {
              db.prepare(
                `
               INSERT INTO item_price_history (id, item_id, supplier_id, unit_price, recorded_by)
               VALUES (?, ?, ?, ?, ?)
            `,
              ).run(
                "IPH-" + Math.random().toString(36).substr(2, 9),
                id,
                supplier_id,
                unit_price,
                email,
              );
            }
          })();

          cacheService.invalidateNamespace("items");
          res.json({ success: true });
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to update price" });
        }
      },
    );

    inventoryRouter.get(
      "/api/inventory/items/:id/price-history",
      requireRole(["PURCHASING", "ENGINEERING", "PPIC", "QA_QC", "PRODUCTION", "WAREHOUSE", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const history = db
            .prepare(
              `
        SELECT h.unit_price, h.created_at, h.recorded_by, s.name as supplier_name, h.supplier_id
        FROM item_price_history h
        JOIN suppliers s ON h.supplier_id = s.id
        WHERE h.item_id = ?
        ORDER BY h.created_at DESC
      `,
            )
            .all(id) as any[];

          // Calculate lowest price active across all suppliers in chronological order
          const chronHistory = [...history].reverse();
          const latestSupplierPrices: { [key: string]: number } = {};
          const processed = chronHistory.map((record) => {
            latestSupplierPrices[record.supplier_id] = record.unit_price;
            const lowestPrice = Math.min(
              ...Object.values(latestSupplierPrices),
            );
            return {
              ...record,
              actual_unit_price: record.unit_price,
              lowest_price: lowestPrice,
            };
          });

          // Return newest first (desc order)
          res.json(processed.reverse());
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to fetch price history" });
        }
      },
    );

    // Check Stock (MRP Logic)
    inventoryRouter.post(
      "/api/mrp/check-stock",
      requireRole(["PRODUCTION", "PPIC", "ENGINEERING", "WAREHOUSE", "PURCHASING"]),
      (req, res) => {
        try {
          const { items, project_id } = req.body; // Array of { item_code, qty, ... }, optional project_id
          const results = [];

          const getItem = db.prepare(`
        SELECT 
          i.id, i.item_code, i.name, i.dimension, i.spec, i.uom, 
          COALESCE(inv.free_stock, 0) as free_stock,
          COALESCE(inv.allocated_stock, 0) as total_allocated
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE i.item_code = ?
      `);

          const getProjectAlloc = db.prepare(`
        SELECT COALESCE(SUM(qty), 0) as alloc
        FROM stock_movements
        WHERE project_id = ? AND item_id = ? AND type IN ('ALLOCATION', 'GRN_ALLOCATION')
      `);

          const getProjectIncoming = db.prepare(`
        SELECT COALESCE(SUM(pri.qty), 0) - COALESCE((
          SELECT SUM(gi.qty_received)
          FROM grn_items gi
          JOIN grns g ON gi.grn_id = g.id
          JOIN purchase_orders po ON g.po_id = po.id
          JOIN pr_items pri2 ON po.id = pri2.po_id AND gi.item_id = pri2.item_id
          JOIN purchase_requests pr2 ON pri2.pr_id = pr2.id
          WHERE pr2.project_id = ? AND gi.item_id = ? AND g.qc_status IN ('PASSED', 'CONDITIONAL')
        ), 0) as incoming
        FROM pr_items pri
        JOIN purchase_requests pr ON pri.pr_id = pr.id
        WHERE pr.project_id = ? AND pri.item_id = ? AND pr.status != 'CANCELLED'
      `);

          for (const reqItem of items) {
            const dbItem = getItem.get(reqItem.item_code) as any;
            if (dbItem) {
              const required = Number(reqItem.qty);
              const free = Number(dbItem.free_stock);

              let incoming = 0;
              if (project_id) {
                const res = getProjectIncoming.get(
                  project_id,
                  dbItem.id,
                  project_id,
                  dbItem.id,
                ) as any;
                incoming = Math.max(0, res.incoming);
              }

              // Available = Free + Pending Purchase Requests for this project
              const available = free + incoming;
              const shortage = Math.max(0, required - available);

              results.push({
                ...dbItem,
                allocated_for_this_project: incoming, // Using this existing field to display incoming
                required_qty: required,
                shortage_qty: shortage,
              });
            } else {
              // If item not found, it should have been caught by frontend,
              // but we return a safe default just in case.
              results.push({
                item_code: reqItem.item_code,
                name: reqItem.name || "Unknown Item",
                uom: reqItem.unit || "PCS",
                free_stock: 0,
                required_qty: Number(reqItem.qty),
                shortage_qty: Number(reqItem.qty),
                notFound: true,
              });
            }
          }
          res.json(results);
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to check stock" });
        }
      },
    );

    // Project urgency levels
    // Delete BOM Item
    inventoryRouter.get(
      "/api/inventory/summary",
      requireRole(["PURCHASING", "WAREHOUSE", "PRODUCTION", "PPIC", "QA_QC", "ENGINEERING"]),
      (req, res) => {
        try {
          const summary = {
            total_skus: (
              db
                .prepare("SELECT COUNT(*) as count FROM items WHERE 1=1")
                .get() as any
            ).count,
            low_stock: (
              db
                .prepare(
                  "SELECT COUNT(*) as count FROM inventory WHERE free_stock < 5",
                )
                .get() as any
            ).count,
            pending_grns: (
              db
                .prepare(
                  "SELECT COUNT(*) as count FROM grns WHERE inventory_updated_at IS NULL AND qc_status IN ('PASSED', 'CONDITIONAL', 'REJECTED')",
                )
                .get() as any
            ).count,
            recent_movements: db
              .prepare(
                `
          SELECT m.*, i.item_code, i.name as item_name 
          FROM stock_movements m 
          JOIN items i ON m.item_id = i.id 
          ORDER BY m.created_at DESC LIMIT 5
        `,
              )
              .all(),
          };
          res.json(summary);
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to fetch summary" });
        }
      },
    );

    // Get Inventory (Comprehensive items & stock ledger)
    inventoryRouter.get(
      "/api/inventory",
      requireRole(["PRODUCTION", "PPIC", "QA_QC", "WAREHOUSE", "ENGINEERING", "PURCHASING", "SALES", "FINANCE", "HR", "MAINTENANCE", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req, res) => {
        try {
          const items = db
            .prepare(
              `
        SELECT i.*, 
               COALESCE(inv.physical_qty, COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0), 0) as physical_qty,
               COALESCE(inv.reserved_qty, COALESCE(inv.allocated_stock, 0), 0) as reserved_qty,
               COALESCE(inv.available_qty, COALESCE(inv.free_stock, 0), 0) as available_qty,
               COALESCE(inv.free_stock, 0) as free_stock, 
               COALESCE(inv.allocated_stock, 0) as allocated_stock,
               COALESCE(NULLIF(i.min_stock, 0), inv.min_stock, 0) as min_stock,
               COALESCE(inv.max_stock, i.max_stock, 0) as max_stock,
               COALESCE((SELECT isp.unit_price FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0 ORDER BY COALESCE(isp.is_preferred, 0) DESC, isp.unit_price ASC LIMIT 1), i.unit_price, 0) as ssot_unit_price,
               (SELECT COUNT(*) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0) as supplier_quotes_count
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE i.deleted_at IS NULL
        ORDER BY i.item_code ASC
      `,
            )
            .all();
          res.json(items);
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to fetch inventory" });
        }
      },
    );

    // Alias for /api/inventory/full
    inventoryRouter.get(
      "/api/inventory/full",
      requireRole(["PRODUCTION", "PPIC", "QA_QC", "WAREHOUSE", "ENGINEERING", "PURCHASING", "SALES", "FINANCE", "HR", "MAINTENANCE", "FC", "ADMIN", "SUPERADMIN", "BOD", "DIRECTOR"]),
      (req, res) => {
        try {
          const items = db
            .prepare(
              `
        SELECT i.*, 
               COALESCE(inv.physical_qty, COALESCE(inv.free_stock, 0) + COALESCE(inv.allocated_stock, 0), 0) as physical_qty,
               COALESCE(inv.reserved_qty, COALESCE(inv.allocated_stock, 0), 0) as reserved_qty,
               COALESCE(inv.available_qty, COALESCE(inv.free_stock, 0), 0) as available_qty,
               COALESCE(inv.free_stock, 0) as free_stock, 
               COALESCE(inv.allocated_stock, 0) as allocated_stock,
               COALESCE(NULLIF(i.min_stock, 0), inv.min_stock, 0) as min_stock,
               COALESCE(inv.max_stock, i.max_stock, 0) as max_stock,
               COALESCE((SELECT isp.unit_price FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0 ORDER BY COALESCE(isp.is_preferred, 0) DESC, isp.unit_price ASC LIMIT 1), i.unit_price, 0) as ssot_unit_price,
               (SELECT COUNT(*) FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0) as supplier_quotes_count,
               (SELECT COUNT(DISTINCT pb.project_id) FROM boms pb WHERE pb.item_id = i.id) as bom_projects_count
        FROM items i
        LEFT JOIN inventory inv ON i.id = inv.item_id
        WHERE i.deleted_at IS NULL
        ORDER BY i.item_code ASC
      `,
            )
            .all();
          res.json(items);
        } catch (error) {
          console.error(error);
          res.status(500).json({ error: "Failed to fetch inventory" });
        }
      },
    );

    // Get Active & Historical Stock Reservations across Projects
    inventoryRouter.get(
      "/api/inventory/reservations",
      requireRole(["PRODUCTION", "PPIC", "QA_QC", "WAREHOUSE", "ENGINEERING", "PURCHASING", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const { project_id, status } = req.query;
          let sql = `
            SELECT
              ir.id,
              ir.item_id,
              ir.project_id,
              COALESCE(ir.spk_id, p.spk_number, ir.project_id) as spk_id,
              ir.qty,
              ir.qty as reserved_qty,
              COALESCE(
                (SELECT SUM(b.required_qty * COALESCE(p.qty, 1)) FROM boms b WHERE b.project_id = ir.project_id AND b.item_id = ir.item_id),
                ir.qty
              ) as required_qty,
              ir.status,
              ir.created_at,
              i.item_code,
              i.name,
              i.name as item_name,
              i.uom,
              i.spec,
              COALESCE(p.name, ir.project_id) as project_name,
              p.status as project_status,
              COALESCE(inv.free_stock, inv.available_qty, 0) as current_free_stock
            FROM inventory_reservations ir
            JOIN items i ON ir.item_id = i.id
            LEFT JOIN projects p ON ir.project_id = p.id
            LEFT JOIN inventory inv ON ir.item_id = inv.item_id
            WHERE 1=1
          `;
          const params: any[] = [];
          if (project_id) {
            sql += ` AND ir.project_id = ?`;
            params.push(project_id);
          }
          if (status && status !== "ALL") {
            sql += ` AND ir.status = ?`;
            params.push(status);
          }
          sql += ` ORDER BY CASE ir.status WHEN 'ACTIVE' THEN 1 WHEN 'CONSUMED' THEN 2 ELSE 3 END ASC, ir.created_at DESC`;
          const rows = db.prepare(sql).all(...params) as any[];
          const enriched = rows.map((r) => {
            const reqQty = Math.max(Number(r.required_qty) || 0, Number(r.qty) || 0);
            const resQty = Math.max(0, Number(r.reserved_qty) || 0);
            return {
              ...r,
              required_qty: reqQty,
              reserved_qty: resQty,
              shortage_qty: Math.max(0, reqQty - resQty),
            };
          });
          res.json(enriched);
        } catch (error: any) {
          console.error("Failed to fetch reservations:", error);
          res.status(500).json({ error: error.message || "Failed to fetch reservations" });
        }
      },
    );

    // Allocate Free Warehouse Stock to a Project Reservation
    inventoryRouter.post(
      "/api/warehouse/reservations/:id/allocate",
      requireRole(["PPIC", "WAREHOUSE", "PRODUCTION", "FC", "ADMIN", "SUPERADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const actor = getActor(req) || req.body?.recorded_by || "PPIC";

          const resRow = db
            .prepare("SELECT * FROM inventory_reservations WHERE id = ?")
            .get(id) as any;
          if (!resRow) {
            return res.status(404).json({ ok: false, error: "Reservation not found" });
          }

          const bomRow = db
            .prepare(
              "SELECT COALESCE(SUM(b.required_qty * COALESCE(p.qty, 1)), 0) as req_qty FROM boms b LEFT JOIN projects p ON b.project_id = p.id WHERE b.project_id = ? AND b.item_id = ?"
            )
            .get(resRow.project_id, resRow.item_id) as any;
          const requiredQty = Math.max(
            Number(bomRow?.req_qty) || 0,
            Number(resRow.qty) || 0
          );
          const currentReserved = Math.max(0, Number(resRow.qty) || 0);
          const shortage = Math.max(0, requiredQty - currentReserved);

          const invRow = db
            .prepare(
              "SELECT COALESCE(free_stock, available_qty, 0) as free_stock FROM inventory WHERE item_id = ?"
            )
            .get(resRow.item_id) as any;
          const availableFree = Math.max(0, Number(invRow?.free_stock) || 0);

          if (availableFree <= 0) {
            return res.status(400).json({
              ok: false,
              error: "No free stock available in Warehouse to allocate.",
            });
          }

          const allocateQty = shortage > 0 ? Math.min(shortage, availableFree) : 0;
          if (allocateQty > 0) {
            db.transaction(() => {
              db.prepare(
                `UPDATE inventory
                 SET free_stock = MAX(0, COALESCE(free_stock, 0) - ?),
                     available_qty = MAX(0, COALESCE(available_qty, 0) - ?),
                     allocated_stock = COALESCE(allocated_stock, 0) + ?,
                     reserved_qty = COALESCE(reserved_qty, 0) + ?
                 WHERE item_id = ?`
              ).run(allocateQty, allocateQty, allocateQty, allocateQty, resRow.item_id);

              db.prepare(
                `UPDATE inventory_reservations
                 SET qty = COALESCE(qty, 0) + ?,
                     status = 'ACTIVE'
                 WHERE id = ?`
              ).run(allocateQty, id);

              const allocFromLoc = resolveLocationId(db, ["LOC-MAIN-STORAGE", "MAIN"]);
              const allocToLoc = resolveLocationId(db, ["LOC-MAIN-WIP", "LOC-MAIN-STORAGE", "MAIN"]);
              db.prepare(
                `INSERT INTO stock_movements (
                   id, item_id, project_id, type, qty, recorded_by, reference_id,
                   from_location_id, to_location_id, reason_code
                 ) VALUES (?, ?, ?, 'ALLOCATION', ?, ?, ?, ?, ?, 'RESERVATION_ALLOCATE')`
              ).run(
                `MOV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                resRow.item_id,
                resRow.project_id,
                allocateQty,
                actor,
                id,
                allocFromLoc,
                allocToLoc
              );
            })();
          }

          cacheService.invalidateNamespace("items");
          res.json({
            ok: true,
            allocated_qty: allocateQty,
            message:
              allocateQty > 0
                ? `Allocated ${allocateQty} unit(s) of free stock to reservation ${id}.`
                : "Reservation is already 100% allocated.",
          });
        } catch (error: any) {
          console.error("Failed to allocate reservation:", error);
          res.status(500).json({
            ok: false,
            error: error.message || "Failed to allocate free stock",
          });
        }
      }
    );

    // Release or Consume an Active Stock Reservation Atomically
    inventoryRouter.post(
      "/api/inventory/reservations/:id/release",
      requireRole(["WAREHOUSE", "PPIC", "PRODUCTION", "FC", "ADMIN"]),
      (req, res) => {
        try {
          const { id } = req.params;
          const { action = "RELEASE" } = req.body; // 'RELEASE' returns to free_stock; 'CONSUME' deducts physical_qty & allocated_stock
          const actor = getActor(req) || "WAREHOUSE";

          const resRow = db
            .prepare("SELECT * FROM inventory_reservations WHERE id = ?")
            .get(id) as any;
          if (!resRow) {
            return res.status(404).json({ error: "Reservation not found" });
          }
          if (resRow.status !== "ACTIVE") {
            return res.status(400).json({ error: `Reservation is already ${resRow.status}` });
          }

          const qty = Math.max(0, Number(resRow.qty) || 0);

          db.transaction(() => {
            const targetStatus = action === "CONSUME" ? "CONSUMED" : "CANCELLED";
            const upd = db
              .prepare(
                `UPDATE inventory_reservations SET status = ? WHERE id = ? AND status = 'ACTIVE'`,
              )
              .run(targetStatus, id);
            if (upd.changes === 0) {
              throw new Error(`Reservation is already processed or no longer ACTIVE.`);
            }

            if (action === "CONSUME") {
              db.prepare(
                `UPDATE inventory
                 SET physical_qty = MAX(0, COALESCE(physical_qty, 0) - ?),
                     allocated_stock = MAX(0, COALESCE(allocated_stock, 0) - ?),
                     reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?)
                 WHERE item_id = ?`,
              ).run(qty, qty, qty, resRow.item_id);

              adjustLocationStockDelta(db, {
                itemId: resRow.item_id,
                preferredLocationId: "LOC-MAIN-STORAGE",
                fallbackLocationIds: ["MAIN"],
                delta: -qty,
              });

              const consumeFromLoc = resolveLocationId(db, ["LOC-MAIN-STORAGE", "MAIN"]);
              const consumeToLoc = resolveLocationId(db, ["LOC-MAIN-WIP"]);
              db.prepare(
                `INSERT INTO stock_movements (
                   id, item_id, project_id, type, qty, recorded_by, reference_id,
                   from_location_id, to_location_id, reason_code
                 ) VALUES (?, ?, ?, 'CONSUMPTION', ?, ?, ?, ?, ?, 'RESERVATION_CONSUME')`,
              ).run(
                `MOV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                resRow.item_id,
                resRow.project_id,
                -qty,
                actor,
                id,
                consumeFromLoc,
                consumeToLoc,
              );
            } else {
              db.prepare(
                `UPDATE inventory
                 SET free_stock = COALESCE(free_stock, 0) + ?,
                     available_qty = COALESCE(available_qty, 0) + ?,
                     allocated_stock = MAX(0, COALESCE(allocated_stock, 0) - ?),
                     reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?)
                 WHERE item_id = ?`,
              ).run(qty, qty, qty, qty, resRow.item_id);
            }
          })();

          cacheService.invalidateNamespace("items");
          res.json({
            ok: true,
            status: action === "CONSUME" ? "CONSUMED" : "CANCELLED",
            message:
              action === "CONSUME"
                ? `Reservation ${id} consumed into production.`
                : `Reservation ${id} released back to Free Stock.`,
          });
        } catch (error: any) {
          console.error("Failed to update reservation:", error);
          res.status(500).json({ error: error.message || "Failed to update reservation" });
        }
      },
    );

    inventoryRouter.post(
      "/api/inventory/adjust-v2",
      requireRole(["WAREHOUSE", "FC", "ADMIN", "SUPERADMIN"]),
      (_req, res) => {
        return res.status(400).json({
          error:
            "Penyesuaian stok manual per baris telah dinonaktifkan. Silakan gunakan tab 'Stock Taking (STO)' di halaman Gudang dan otorisasi selisih di halaman Finance / Book Closing.",
        });
      },
    );

    inventoryRouter.post(
      "/api/inventory/reset",
      requireRole(["FC", "BOD", "SUPERADMIN"]),
      (_req, res) => {
        return res.status(400).json({
          error: "Akses reset stok langsung dinonaktifkan demi integritas Buku Besar (GL) & Kartu Stok. Gunakan fitur 'Stock Taking Opname (STO)' untuk menyesuaikan saldo stok secara akuntabel.",
        });
      },
    );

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

    inventoryRouter.get(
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
    inventoryRouter.post(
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
    inventoryRouter.post(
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
    inventoryRouter.post(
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
    inventoryRouter.post(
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

    // --- BOM TEMPLATES ---
    inventoryRouter.get("/api/bom-templates", (req, res) => {
      try {
        const templates = db
          .prepare("SELECT * FROM bom_templates ORDER BY created_at DESC")
          .all();
        res.json(templates);
      } catch (error) {
        res.status(500).json({ error: "Failed to fetch templates" });
      }
    });

    inventoryRouter.get("/api/bom-templates/:id", (req, res) => {
      try {
        const template = db
          .prepare("SELECT * FROM bom_templates WHERE id = ?")
          .get(req.params.id) as any;
        if (!template)
          return res.status(404).json({ error: "Template not found" });
        const items = db
          .prepare(
            `
        SELECT ti.*, i.item_code, i.name as item_name, i.uom
        FROM bom_template_items ti
        JOIN items i ON ti.item_id = i.id
        WHERE ti.template_id = ?
      `,
          )
          .all(req.params.id);
        res.json({ ...template, items });
      } catch (error) {
        res.status(500).json({ error: "Failed to fetch template details" });
      }
    });

    inventoryRouter.post(
      "/api/projects/:id/save-as-template",
      requireRole(["ENGINEERING", "PPIC", "PRODUCTION", "FC", "ADMIN"]),
      (req, res) => {
        const { id } = req.params;
        const { name, description } = req.body;
        try {
          const templateId = "BMT-" + Math.random().toString(36).substr(2, 9);
          db.transaction(() => {
            db.prepare(
              "INSERT INTO bom_templates (id, name, description) VALUES (?, ?, ?)",
            ).run(templateId, name, description);

            const boms = db
              .prepare("SELECT * FROM boms WHERE project_id = ?")
              .all(id) as any[];
            const insertItem = db.prepare(`
          INSERT INTO bom_template_items (id, template_id, item_id, dimension, spec, required_qty, unit_price)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

            for (const bom of boms) {
              insertItem.run(
                "BTI-" + Math.random().toString(36).substr(2, 9),
                templateId,
                bom.item_id,
                bom.dimension,
                bom.spec,
                bom.required_qty,
                bom.unit_price,
              );
            }
          })();
          res.json({ success: true, id: templateId });
        } catch (error) {
          res.status(500).json({ error: "Failed to save template" });
        }
      },
    );

    inventoryRouter.post(
      "/api/projects/:id/clone-bom",
      requireRole(["ENGINEERING", "PPIC", "PRODUCTION", "FC", "ADMIN"]),
      (req, res) => {
        const { id } = req.params;
        const { reference_project_id } = req.body;
        try {
          db.transaction(() => {
            const items = db
              .prepare("SELECT * FROM boms WHERE project_id = ?")
              .all(reference_project_id) as any[];
            const insertBom = db.prepare(`
          INSERT INTO boms (id, project_id, item_id, dimension, spec, required_qty, unit_price)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);

            for (const item of items) {
              insertBom.run(
                "BOM-" + Math.random().toString(36).substr(2, 9),
                id,
                item.item_id,
                item.dimension,
                item.spec,
                item.required_qty,
                item.unit_price,
              );
            }
            db.prepare(
              "UPDATE projects SET bq_updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            ).run(id);
          })();
          res.json({ success: true });
        } catch (error) {
          res.status(500).json({ error: "Failed to clone BOM" });
        }
      },
    );
