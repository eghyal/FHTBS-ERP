import { useEffect, useCallback } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { localDb, InventoryItem } from "../services/localOfflineDbService";
import { apiFetch } from "../utils/api";
import { useSyncEngine } from "./useSyncEngine";

export function useInventoryLocal(user: any) {
  const { isOnline, triggerSync } = useSyncEngine();

  // Reactive binding to local IndexedDB
  const localInventory = useLiveQuery(
    () => localDb.inventory.orderBy("lastModified").reverse().toArray(),
    [],
  );

  const fetchFromCloud = useCallback(async () => {
    if (!isOnline || !user) return;
    try {
      const res = await apiFetch(
        "/api/inventory",
        { skipCache: true },
        user?.username,
      );
      if (res.ok && Array.isArray(res.data)) {
        const cloudItemIds = new Set(res.data.map((item: any) => item.id));
        const pendingActions = await localDb.offlineActions
          .where("status")
          .equals("pending")
          .toArray();
        const activePendingItemIds = new Set(
          pendingActions
            .filter((a) => a.entity === "inventory" && a.payload?.id)
            .map((a) => String(a.payload.id)),
        );

        const allLocal = await localDb.inventory.toArray();
        const idsToDelete = allLocal
          .filter(
            (item) =>
              !cloudItemIds.has(item.id) &&
              !(
                (item.syncStatus === "draft" ||
                  item.syncStatus === "modified") &&
                activePendingItemIds.has(item.id)
              ),
          )
          .map((item) => item.id);
        if (idsToDelete.length > 0) {
          await localDb.inventory.bulkDelete(idsToDelete);
        }

        if (res.data.length > 0) {
          const toUpsert = res.data.map((item: any) => ({
            ...item,
            syncStatus: "synced" as const,
            lastModified: Date.now(),
          }));
          await localDb.inventory.bulkPut(toUpsert);
        }
      }
    } catch (err) {
      console.error("Failed to fetch inventory from cloud", err);
    }
  }, [isOnline, user]);

  // Initial cloud fetch when coming online
  useEffect(() => {
    if (isOnline) {
      fetchFromCloud();
    }
  }, [isOnline, fetchFromCloud]);

  const removeLocalInventoryItem = useCallback(async (id: string) => {
    await localDb.inventory.delete(id);
    const matchingActions = await localDb.offlineActions
      .where("entity")
      .equals("inventory")
      .filter((a) => a.payload?.id === id)
      .toArray();
    if (matchingActions.length > 0) {
      await localDb.offlineActions.bulkDelete(
        matchingActions.map((a) => a.id!).filter(Boolean),
      );
    }
  }, []);

  const addInventoryLocal = async (itemData: Partial<InventoryItem>) => {
    const tempId = "draft_" + Math.random().toString(36).substring(2, 11);
    const newItem = {
      ...itemData,
      id: tempId,
      free_stock: itemData.quantity || 0,
      allocated_stock: 0,
      syncStatus: "draft" as const,
      lastModified: Date.now(),
    } as any;

    await localDb.inventory.add(newItem);

    await localDb.offlineActions.add({
      entity: "inventory",
      action: "CREATE",
      payload: newItem,
      timestamp: Date.now(),
      status: "pending",
    });

    if (isOnline) triggerSync();
  };

  const adjustStockLocal = async (
    id: string,
    qtyDiff: number,
    reason: string,
  ) => {
    const item = await localDb.inventory.get(id);
    if (!item) return;

    const currentQty = (item as any).free_stock || item.quantity || 0;
    const newQty = currentQty + qtyDiff;

    const updated = {
      ...item,
      free_stock: newQty,
      quantity: newQty,
      syncStatus: "modified" as const,
      lastModified: Date.now(),
    };

    await localDb.inventory.update(id, updated);

    await localDb.offlineActions.add({
      entity: "inventory",
      action: "UPDATE",
      payload: {
        id,
        quantity_diff: qtyDiff,
        reason,
      },
      timestamp: Date.now(),
      status: "pending",
    });

    if (isOnline) triggerSync();
  };

  return {
    inventory: localInventory || [],
    isLoading: localInventory === undefined,
    addInventoryLocal,
    adjustStockLocal,
    removeLocalInventoryItem,
    refreshCloud: fetchFromCloud,
  };
}
