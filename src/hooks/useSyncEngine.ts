import { useEffect, useState, useCallback } from "react";
import { localDb } from "../services/localOfflineDbService";
import { useNotifications } from "../contexts/NotificationContext";

export function useSyncEngine() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState(false);
  const { addNotification } = useNotifications();

  // Network listener
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const triggerSync = useCallback(async () => {
    if (!isOnline || isSyncing) return;

    try {
      setIsSyncing(true);

      // 1. Get all pending offline actions
      const pendingActions = await localDb.offlineActions
        .where("status")
        .equals("pending")
        .sortBy("timestamp");

      if (pendingActions.length === 0) {
        setIsSyncing(false);
        return;
      }

      console.log(
        `[SyncEngine] Processing ${pendingActions.length} pending actions`,
      );

      let successCount = 0;
      let failCount = 0;

      let username = "";
      const storedUser = localStorage.getItem("erp_user");
      if (storedUser) {
        try {
          username = JSON.parse(storedUser).username;
        } catch (e) {}
      }

      // 2. Process queue sequentially to maintain order
      for (const action of pendingActions) {
        try {
          // Map entity/action to actual REST endpoints
          let url = "";
          let method = "";
          let body: any = undefined;

          if (action.entity === "customers") {
            const base = "/api/sales/customers";
            if (action.action === "CREATE") {
              url = base;
              method = "POST";
              body = action.payload;
              // Remove temp id before sending
              if (body.id && body.id.startsWith("draft_")) {
                delete body.id;
              }
            } else if (action.action === "UPDATE") {
              url = `${base}/${action.payload.id}`;
              method = "PUT";
              body = action.payload;
            } else if (action.action === "DELETE") {
              url = `${base}/${action.payload.id}`;
              method = "DELETE";
            }
          } else if (action.entity === "inventory") {
            if (action.action === "CREATE") {
              url = "/api/items";
              method = "POST";
              body = action.payload;
              if (body.id && body.id.startsWith("draft_")) {
                delete body.id;
              }
            } else if (action.action === "UPDATE") {
              // Dedicated Stock Adjustment API mapping
              url = "/api/inventory/adjust";
              method = "POST";
              body = {
                item_id: action.payload.id,
                delta: action.payload.quantity_diff || 0,
                reason: action.payload.reason || "Offline Stock Adjustment",
              };
            }
          }

          if (!url) {
            throw new Error(
              `No sync endpoint mapped for entity "${action.entity}" and action "${action.action}"`
            );
          }

          const { apiFetch } = await import("../utils/api");
          const res = await apiFetch(
            url,
            {
              method,
              body: body ? JSON.stringify(body) : undefined,
            },
            username,
          );

          if (!res.ok) {
            throw new Error(res.error || "Failed to sync");
          }

          // Mark action successfully synced
          await localDb.offlineActions.update(action.id!, { status: "synced" });

          // Update entity sync status locally
          if (action.entity === "customers" && action.payload.id) {
            await localDb.customers.update(action.payload.id, {
              syncStatus: "synced",
            });
          } else if (action.entity === "inventory" && action.payload.id) {
            await localDb.inventory.update(action.payload.id, {
              syncStatus: "synced",
            });
          }

          successCount++;
        } catch (err: any) {
          console.error("[SyncEngine] Failed to sync action:", action, err);
          await localDb.offlineActions.update(action.id!, {
            status: "failed",
            error: err.message || "Unknown error",
          });
          failCount++;
        }
      }

      if (successCount > 0) {
        addNotification(
          "SUCCESS",
          "Data Synchronized",
          `${successCount} updates synced to cloud.`,
        );
      }
      if (failCount > 0) {
        addNotification(
          "ERROR",
          "Sync Failed",
          `${failCount} updates failed to sync.`,
        );
      }

      setIsSyncing(false);
    } catch (err) {
      console.error("[SyncEngine] Critical sync error", err);
      setIsSyncing(false);
    }
  }, [isOnline, isSyncing, addNotification]);

  // Auto-sync interval disabled to prevent continuous refresh glitches
  useEffect(() => {
    // No-op background polling
  }, []);

  return { isOnline, isSyncing, triggerSync };
}
