import { Router, type Response } from "express";
import { requireRole, getActor, type AuthenticatedRequest } from "../../middleware/auth.ts";
import { validateBody } from "../../middleware/validate.ts";
import {
  CreateWarehouseLocationSchema,
  UpdateWarehouseLocationSchema,
  LocationStockTransferSchema,
  StockDisposeSchema,
  RegisterItemInstanceSchema,
  SaveWarehouseLayoutSchema,
} from "../../schemas/index.ts";
import { z } from "zod";
import {
  locationService,
  WarehouseDomainError,
  type ActorIdentity,
} from "../../services/warehouse/locationService.ts";
import { layoutService } from "../../services/warehouse/layoutService.ts";
import { inventoryService } from "../../services/inventoryService.ts";

export const warehouseLocationsRouter = Router();

function getActorIdentity(req: AuthenticatedRequest): ActorIdentity {
  return {
    id: req.userId || getActor(req),
    username: getActor(req),
    role: req.userRole || req.user?.role || "",
  };
}

function handleDomainError(res: Response, err: any, fallbackMessage: string) {
  if (err instanceof WarehouseDomainError) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
    });
  }
  const status = Number(err?.status) || 500;
  return res.status(status >= 400 && status < 600 ? status : 500).json({
    error: err?.message || fallbackMessage,
    code: err?.code,
  });
}

// 1. GET /api/warehouse/locations/tree
warehouseLocationsRouter.get(
  "/api/warehouse/locations/tree",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  (_req, res) => {
    try {
      const tree = locationService.getLocationTree();
      return res.json({ success: true, tree });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to load location hierarchy.");
    }
  },
);

// 2. GET /api/warehouse/locations/items/:itemId/history (Inspector Drawer ledger timeline)
warehouseLocationsRouter.get(
  "/api/warehouse/locations/items/:itemId/history",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  (req, res) => {
    try {
      const itemId = String(req.params.itemId || "");
      const locationId = req.query.location_id ? String(req.query.location_id) : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : undefined;
      const history = locationService.getItemMovementHistory(itemId, {
        location_id: locationId,
        limit,
      });
      return res.json({ success: true, ...history });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to fetch item movement history.");
    }
  },
);

// 3. GET /api/warehouse/locations/:id/contents
warehouseLocationsRouter.get(
  "/api/warehouse/locations/:id/contents",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  (req, res) => {
    try {
      const locationId = String(req.params.id || "");
      const result = locationService.getLocationContents(locationId, {
        search: req.query.search ? String(req.query.search) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        tracking_type: req.query.tracking_type ? String(req.query.tracking_type) : undefined,
        include_descendants:
          req.query.include_descendants !== undefined
            ? req.query.include_descendants !== "false" && req.query.include_descendants !== "0"
            : true,
        include_empty:
          req.query.include_empty === "true" || req.query.include_empty === "1",
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 50,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to fetch location contents.");
    }
  },
);

// 4. POST /api/warehouse/locations
warehouseLocationsRouter.post(
  "/api/warehouse/locations",
  requireRole(["WAREHOUSE", "FC", "ADMIN"]),
  validateBody(CreateWarehouseLocationSchema),
  (req: AuthenticatedRequest, res) => {
    try {
      const created = locationService.createLocation({
        ...req.body,
        actor: getActorIdentity(req),
      });
      return res.status(201).json({ success: true, location: created });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to create location.");
    }
  },
);

// 5. POST /api/warehouse/locations/transfer
warehouseLocationsRouter.post(
  "/api/warehouse/locations/transfer",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  validateBody(LocationStockTransferSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = getActorIdentity(req);
      const data = await inventoryService.transferStock(
        {
          ...req.body,
          actor,
        },
        actor,
      );
      return res.json({ success: true, data });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to transfer stock.");
    }
  },
);

// 6. POST /api/warehouse/locations/dispose
warehouseLocationsRouter.post(
  "/api/warehouse/locations/dispose",
  requireRole(["QA_QC", "FC", "ADMIN"]),
  validateBody(StockDisposeSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = getActorIdentity(req);
      const data = await inventoryService.disposeStock(
        {
          ...req.body,
          actor,
        },
        actor,
      );
      return res.json({ success: true, data });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to scrap/dispose stock.");
    }
  },
);

// 6b. POST /api/warehouse/locations/instances (Register serialized item instance)
warehouseLocationsRouter.post(
  "/api/warehouse/locations/instances",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  validateBody(RegisterItemInstanceSchema),
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = getActorIdentity(req);
      const instance = await inventoryService.registerItemInstance(req.body, actor);
      return res.status(201).json({ success: true, instance });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to register serialized instance.");
    }
  },
);

// 6c. PATCH /api/warehouse/locations/items/:itemId/tracking (Opt-in bulk/lot/serialized)
warehouseLocationsRouter.patch(
  "/api/warehouse/locations/items/:itemId/tracking",
  requireRole(["WAREHOUSE", "FC", "ADMIN"]),
  validateBody(z.object({ tracking_type: z.enum(["bulk", "lot", "serialized"]) })),
  async (req: AuthenticatedRequest, res) => {
    try {
      const actor = getActorIdentity(req);
      const itemId = String(req.params.itemId || "");
      const updated = await inventoryService.updateItemTrackingType(
        itemId,
        req.body.tracking_type,
        actor,
      );
      return res.json({ success: true, ...updated });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to update item tracking mode.");
    }
  },
);

// 7. PATCH /api/warehouse/locations/:id
warehouseLocationsRouter.patch(
  "/api/warehouse/locations/:id",
  requireRole(["WAREHOUSE", "FC", "ADMIN"]),
  validateBody(UpdateWarehouseLocationSchema),
  (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "");
      const updated = locationService.updateLocation(id, {
        ...req.body,
        actor: getActorIdentity(req),
      });
      return res.json({ success: true, location: updated });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to update location.");
    }
  },
);

// 8. DELETE /api/warehouse/locations/:id
warehouseLocationsRouter.delete(
  "/api/warehouse/locations/:id",
  requireRole(["FC", "ADMIN"]),
  (req: AuthenticatedRequest, res) => {
    try {
      const id = String(req.params.id || "");
      const deleted = locationService.softDeleteLocation(id, getActorIdentity(req));
      return res.json({ success: true, location: deleted });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to delete location.");
    }
  },
);

// 9. GET /api/warehouse/layouts (List warehouse roots & blueprint summaries)
warehouseLocationsRouter.get(
  "/api/warehouse/layouts",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  (_req, res) => {
    try {
      const layouts = layoutService.listWarehouseLayouts();
      return res.json({ success: true, layouts });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to list warehouse layouts.");
    }
  },
);

// 10. GET /api/warehouse/layouts/:warehouseId (Get grid blueprint + live bin occupancy metrics)
warehouseLocationsRouter.get(
  "/api/warehouse/layouts/:warehouseId",
  requireRole(["WAREHOUSE", "QA_QC", "FC", "ADMIN"]),
  (req, res) => {
    try {
      const warehouseId = String(req.params.warehouseId || "MAIN");
      const data = layoutService.getWarehouseLayout(warehouseId);
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to load warehouse floorplan layout.");
    }
  },
);

// 11. PUT /api/warehouse/layouts/:warehouseId (Save grid floorplan & auto-sync ERP rack/bin locations)
warehouseLocationsRouter.put(
  "/api/warehouse/layouts/:warehouseId",
  requireRole(["WAREHOUSE", "FC", "ADMIN"]),
  validateBody(SaveWarehouseLayoutSchema),
  (req: AuthenticatedRequest, res) => {
    try {
      const warehouseId = String(req.params.warehouseId || "MAIN");
      const result = layoutService.saveWarehouseLayout(warehouseId, {
        ...req.body,
        actor: getActorIdentity(req),
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return handleDomainError(res, err, "Failed to save warehouse layout.");
    }
  },
);
