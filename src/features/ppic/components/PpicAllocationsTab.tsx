import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import { PackageCheck, CheckCircle2, AlertTriangle } from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";
import { StatCard } from "@/shared/ui/StatCard";
import { SectionCard } from "@/shared/ui/SectionCard";
import { FilterToolbar } from "@/shared/ui/FilterToolbar";
import { DataPagination } from "@/shared/ui/DataPagination";
import { WarehouseReservationsTab } from "@/features/inventory/components/ReservationsTab";

export const PpicAllocationsTab = memo(function PpicAllocationsTab() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [reservations, setReservations] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, pageSize]);

  const fetchReservations = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch("/api/inventory/reservations", {}, user?.username);
      if (res.ok) {
        const list = Array.isArray(res.data)
          ? res.data
          : Array.isArray(res.data?.data)
            ? res.data.data
            : [];
        setReservations(list);
      } else {
        showToast(res.error || "Failed to load material reservations", "error");
      }
    } catch (err) {
      console.error("Failed to fetch reservations:", err);
      showToast("Failed to load material reservations", "error");
    } finally {
      setIsLoading(false);
    }
  }, [showToast, user?.username]);

  useEffect(() => {
    fetchReservations();
  }, [fetchReservations]);

  const handleAllocateReservation = useCallback(
    async (reservationId: string) => {
      try {
        const res = await apiFetch(
          `/api/warehouse/reservations/${reservationId}/allocate`,
          {
            method: "POST",
            body: JSON.stringify({
              recorded_by: user?.username || "PPIC_PLANNER",
            }),
          },
          user?.username,
        );
        if (res.ok && res.data?.ok) {
          showToast(
            res.data.message || "Free stock allocated to project reservation",
            "success",
          );
          fetchReservations();
        } else {
          showToast(
            res.error || res.data?.error || "Failed to allocate free stock",
            "error",
          );
        }
      } catch (err: any) {
        showToast(err?.message || "Error allocating reservation", "error");
      }
    },
    [fetchReservations, showToast, user?.username],
  );

  const enrichedReservations = useMemo(() => {
    return reservations.map((r: any) => {
      const reqQty = Number(r.required_qty ?? r.qty ?? 0);
      const lockedQty = Number(r.reserved_qty ?? r.qty ?? 0);
      const shortageQty = Math.max(0, Number(r.shortage_qty ?? reqQty - lockedQty));
      const isShortage =
        r.status === "SHORTAGE" || r.status === "PARTIAL" || shortageQty > 0;
      return {
        ...r,
        item_name: r.item_name || r.name || "Material Item",
        required_qty: reqQty,
        reserved_qty: lockedQty,
        shortage_qty: shortageQty,
        isShortage,
      };
    });
  }, [reservations]);

  const filteredReservations = useMemo(() => {
    return enrichedReservations.filter((r: any) => {
      if (statusFilter === "SHORTAGE" && !r.isShortage) return false;
      if (statusFilter === "RESERVED" && r.isShortage) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const mProj = String(r.project_name || r.project_id || "").toLowerCase().includes(q);
        const mCode = String(r.item_code || "").toLowerCase().includes(q);
        const mName = String(r.item_name || "").toLowerCase().includes(q);
        if (!mProj && !mCode && !mName) return false;
      }
      return true;
    });
  }, [enrichedReservations, searchQuery, statusFilter]);

  const paginatedReservations = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredReservations.slice(start, start + pageSize);
  }, [filteredReservations, currentPage, pageSize]);

  const totalCount = enrichedReservations.length;
  const shortageCount = enrichedReservations.filter((r) => r.isShortage).length;
  const readyCount = Math.max(0, totalCount - shortageCount);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <StatCard
          title="Total Project Reservations"
          value={totalCount}
          subtitle="Synchronized with Warehouse SSOT"
          icon={<PackageCheck />}
          variant="default"
        />
        <StatCard
          title="Fully Allocated"
          value={readyCount}
          subtitle="Stock locked & ready for MES issue"
          icon={<CheckCircle2 />}
          variant="success"
        />
        <StatCard
          title="Active Shortages"
          value={shortageCount}
          subtitle="Requires free-stock lock or MRP PO"
          icon={<AlertTriangle />}
          variant={shortageCount > 0 ? "danger" : "success"}
        />
      </div>

      <SectionCard
        flush
        title="Material Reservations & Free-Stock Allocations"
        subtitle="Synced with warehouse inventory to prevent duplicate SPK allocations."
        actions={
          <FilterToolbar
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            searchPlaceholder="Search project, SKU code, or material..."
            selects={[
              {
                id: "allocation-status-filter",
                value: statusFilter,
                onChange: setStatusFilter,
                ariaLabel: "Filter by reservation status",
                options: [
                  { value: "ALL", label: "All Reservations" },
                  { value: "SHORTAGE", label: "Shortage Only" },
                  { value: "RESERVED", label: "Allocated Only" },
                ],
              },
            ]}
            hasActiveFilters={Boolean(searchQuery || statusFilter !== "ALL")}
            onReset={() => {
              setSearchQuery("");
              setStatusFilter("ALL");
            }}
            onRefresh={fetchReservations}
            isRefreshing={isLoading}
            refreshTitle="Refresh Reservations"
          />
        }
        footer={
          filteredReservations.length > 0 ? (
            <DataPagination
              currentPage={currentPage}
              totalItems={filteredReservations.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
              pageSizeOptions={[15, 30, 50]}
              itemLabel="reservations"
            />
          ) : undefined
        }
      >
        <WarehouseReservationsTab
          unbordered
          reservations={paginatedReservations}
          onAllocateReservation={handleAllocateReservation}
        />
      </SectionCard>
    </div>
  );
});
