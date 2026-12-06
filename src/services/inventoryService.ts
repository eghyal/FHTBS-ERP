import {
  inventoryRepository,
  type StockAdjustmentDto,
  type StockTransferDto,
  type StockDisposeDto,
  type RegisterItemInstanceDto,
} from "../repositories/inventoryRepository.ts";
import { type ActorInput, WarehouseDomainError } from "./warehouse/locationService.ts";

export class InventoryService {
  /**
   * Get items list
   */
  async getItems(filter: { search?: string; type?: string; limit?: number }) {
    return inventoryRepository.getItems(filter);
  }

  /**
   * Create new item
   */
  async createItem(item: {
    item_code: string;
    name: string;
    type?: string;
    uom?: string;
    dimension?: string | null;
    spec?: string | null;
    unit_price?: number;
    lead_time_days?: number;
    initial_stock?: number;
    tracking_type?: "bulk" | "lot" | "serialized";
    warehouse_id?: string;
  }) {
    return inventoryRepository.createItem(item);
  }

  /**
   * Execute stock adjustment with validation
   */
  async adjustStock(dto: StockAdjustmentDto, userEmail: string, targetDb?: any) {
    if (dto.quantity <= 0) {
      throw new WarehouseDomainError(400, "INVALID_QTY", "Adjustment quantity must be greater than 0.");
    }
    return inventoryRepository.adjustStock(dto, userEmail, targetDb);
  }

  /**
   * Execute warehouse/location stock transfer with validation
   */
  async transferStock(dto: StockTransferDto, actor: ActorInput, targetDb?: any) {
    const qty = Number(dto.qty ?? dto.quantity ?? 0);
    const fromLoc = dto.from_location_id ?? dto.source_warehouse_id;
    const toLoc = dto.to_location_id ?? dto.target_warehouse_id;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new WarehouseDomainError(400, "INVALID_QTY", "Transfer quantity must be greater than 0.");
    }
    if (fromLoc && toLoc && fromLoc === toLoc) {
      throw new WarehouseDomainError(400, "SAME_LOCATION", "Target location cannot be the same as source location.");
    }
    return inventoryRepository.transferStock(dto, actor, targetDb);
  }

  /**
   * Register individual serialized asset / tool instance (`item_instances`)
   */
  async registerItemInstance(dto: RegisterItemInstanceDto, actor: ActorInput, targetDb?: any) {
    return inventoryRepository.registerItemInstance(dto, actor, targetDb);
  }

  /**
   * Opt item into bulk, lot, or serialized tracking
   */
  async updateItemTrackingType(
    itemId: string,
    trackingType: "bulk" | "lot" | "serialized",
    actor: ActorInput,
    targetDb?: any,
  ) {
    return inventoryRepository.updateItemTrackingType(itemId, trackingType, actor, targetDb);
  }

  /**
   * Execute terminal SCRAP or DISPOSE with mandatory reason_code and GL write-off posting
   */
  async disposeStock(dto: StockDisposeDto, actor: ActorInput, targetDb?: any) {
    return inventoryRepository.disposeStock(dto, actor, targetDb);
  }

  /**
   * Soft-delete item strictly blocked if historical stock_movements exist
   */
  async softDeleteItem(itemId: string, actor: ActorInput, targetDb?: any) {
    return inventoryRepository.softDeleteItem(itemId, actor, targetDb);
  }
}

export const inventoryService = new InventoryService();
