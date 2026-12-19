import { useEffect, useCallback } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { localDb, Customer } from "../services/localOfflineDbService";
import { apiFetch } from "../utils/api";
import { useSyncEngine } from "./useSyncEngine";

export function useCustomersLocal(user: any) {
  const { isOnline, triggerSync } = useSyncEngine();

  // Reactive binding to local IndexedDB
  const localCustomers = useLiveQuery(
    () => localDb.customers.orderBy("lastModified").reverse().toArray(),
    [],
  );

  const fetchFromCloud = useCallback(async () => {
    if (!isOnline || !user) return;
    try {
      const res = await apiFetch(
        "/api/sales/customers",
        { skipCache: true },
        user?.username,
      );
      if (res.ok && Array.isArray(res.data)) {
        const cloudIds = new Set(res.data.map((c: any) => c.id));
        const pendingActions = await localDb.offlineActions
          .where("status")
          .equals("pending")
          .toArray();
        const activePendingCustomerIds = new Set(
          pendingActions
            .filter((a) => a.entity === "customers" && a.payload?.id)
            .map((a) => String(a.payload.id)),
        );

        const allLocal = await localDb.customers.toArray();
        const idsToDelete = allLocal
          .filter(
            (c) =>
              !cloudIds.has(c.id) &&
              !(
                (c.syncStatus === "draft" || c.syncStatus === "modified") &&
                activePendingCustomerIds.has(c.id)
              ),
          )
          .map((c) => c.id);
        if (idsToDelete.length > 0) {
          await localDb.customers.bulkDelete(idsToDelete);
        }

        if (res.data.length > 0) {
          const toUpsert = res.data.map((c: any) => ({
            ...c,
            syncStatus: "synced" as const,
            lastModified: Date.now(),
          }));
          await localDb.customers.bulkPut(toUpsert);
        }
      }
    } catch (err) {
      console.error("Failed to fetch from cloud", err);
    }
  }, [isOnline, user]);

  // Initial cloud fetch when coming online
  useEffect(() => {
    if (isOnline) {
      fetchFromCloud();
    }
  }, [isOnline, fetchFromCloud]);

  const removeLocalCustomer = useCallback(async (id: string) => {
    await localDb.customers.delete(id);
    const matchingActions = await localDb.offlineActions
      .where("entity")
      .equals("customers")
      .filter((a) => a.payload?.id === id)
      .toArray();
    if (matchingActions.length > 0) {
      await localDb.offlineActions.bulkDelete(
        matchingActions.map((a) => a.id!).filter(Boolean),
      );
    }
  }, []);

  const addCustomerLocal = async (customerData: Partial<Customer>) => {
    const tempId = "draft_" + Math.random().toString(36).substring(2, 11);
    const newCustomer = {
      ...customerData,
      id: tempId,
      syncStatus: "draft" as const,
      lastModified: Date.now(),
    } as Customer;

    await localDb.customers.add(newCustomer);

    await localDb.offlineActions.add({
      entity: "customers",
      action: "CREATE",
      payload: newCustomer,
      timestamp: Date.now(),
      status: "pending",
    });

    if (isOnline) triggerSync();
  };

  const updateCustomerLocal = async (
    id: string,
    customerData: Partial<Customer>,
  ) => {
    const updated = {
      ...customerData,
      syncStatus: "modified" as const,
      lastModified: Date.now(),
    };

    await localDb.customers.update(id, updated);

    await localDb.offlineActions.add({
      entity: "customers",
      action: "UPDATE",
      payload: { id, ...customerData },
      timestamp: Date.now(),
      status: "pending",
    });

    if (isOnline) triggerSync();
  };

  const deleteCustomerLocal = async (id: string) => {
    await localDb.customers.delete(id);

    await localDb.offlineActions.add({
      entity: "customers",
      action: "DELETE",
      payload: { id },
      timestamp: Date.now(),
      status: "pending",
    });

    if (isOnline) triggerSync();
  };

  return {
    customers: localCustomers || [],
    isLoading: localCustomers === undefined,
    addCustomerLocal,
    updateCustomerLocal,
    deleteCustomerLocal,
    removeLocalCustomer,
    refreshCloud: fetchFromCloud,
  };
}
