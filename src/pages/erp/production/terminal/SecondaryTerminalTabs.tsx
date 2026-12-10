import React, { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Package,
  RefreshCw,
  Search,
  Send,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  Select,
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from "@/components/ui/index";
import type { SelectOptionItem } from "./types";

interface FloorRequestTabProps {
  frType: string;
  onFrTypeChange: (v: string) => void;
  frCategory: string;
  onFrCategoryChange: (v: string) => void;
  frTitle: string;
  onFrTitleChange: (v: string) => void;
  frQty: string;
  onFrQtyChange: (v: string) => void;
  frUnit: string;
  onFrUnitChange: (v: string) => void;
  frMachineId: string;
  onFrMachineIdChange: (v: string) => void;
  frDesc: string;
  onFrDescChange: (v: string) => void;
  frPhotoUrl: string;
  onFrPhotoUrlChange: (v: string) => void;
  machineOptions: SelectOptionItem[];
  isSubmittingFr: boolean;
  onSubmitFloorRequest: (e: React.FormEvent) => void;
  requests: any[];
  closingFrId: string | null;
  onCloseFloorRequest: (id: string) => void;
  loadingDashboard: boolean;
  onRefresh: () => void;
}

export function FloorRequestTab({
  frType,
  onFrTypeChange,
  frCategory,
  onFrCategoryChange,
  frTitle,
  onFrTitleChange,
  frQty,
  onFrQtyChange,
  frUnit,
  onFrUnitChange,
  frMachineId,
  onFrMachineIdChange,
  frDesc,
  onFrDescChange,
  frPhotoUrl,
  onFrPhotoUrlChange,
  machineOptions,
  isSubmittingFr,
  onSubmitFloorRequest,
  requests,
  closingFrId,
  onCloseFloorRequest,
  loadingDashboard,
  onRefresh,
}: FloorRequestTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      <Card className="lg:col-span-5" padding="lg">
        <CardHeader
          title="Create Floor Request"
          subtitle="Request materials, tooling, or support"
          icon={<Package />}
        />
        <form onSubmit={onSubmitFloorRequest} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Request Type"
              value={frType}
              onChange={(e) => onFrTypeChange(e.target.value)}
              options={[
                { value: "MATERIAL", label: "Material Shortage (Auto-PR)" },
                { value: "TOOL", label: "Tool / Fixture" },
                { value: "MACHINE", label: "Machine Assistance" },
                { value: "QC_CHECK", label: "QC Inspection" },
                { value: "SAFETY", label: "Safety Equipment" },
                { value: "MAINTENANCE", label: "Maintenance" },
                { value: "DOCUMENT", label: "Drawing / Revision" },
                { value: "OTHER", label: "Other Issue" },
              ]}
            />
            <Select
              label="Urgency Level"
              value={frCategory}
              onChange={(e) => onFrCategoryChange(e.target.value)}
              options={[
                { value: "URGENT", label: "Urgent (Line Blocker)" },
                { value: "NORMAL", label: "Normal Priority" },
                { value: "LOW", label: "Low Priority" },
              ]}
            />
          </div>

          <Input
            label="Request Title"
            placeholder="e.g. 20 pcs Steel Plate 5mm for Station 2"
            value={frTitle}
            onChange={(e) => onFrTitleChange(e.target.value)}
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Quantity Needed"
              type="number"
              placeholder="e.g. 20"
              value={frQty}
              onChange={(e) => onFrQtyChange(e.target.value)}
              className="font-mono tabular-nums"
            />
            <Input
              label="Unit of Measure (UOM)"
              placeholder="PCS / KG / MTR"
              value={frUnit}
              onChange={(e) => onFrUnitChange(e.target.value)}
            />
          </div>

          <Select
            label="Related Machine (Optional)"
            searchable
            value={frMachineId}
            onChange={(e) => onFrMachineIdChange(e.target.value)}
            options={machineOptions}
          />

          <Textarea
            label="Description"
            rows={3}
            placeholder="Include WOT, station, or material specifications..."
            value={frDesc}
            onChange={(e) => onFrDescChange(e.target.value)}
          />

          <Input
            label="Photo URL (Optional)"
            placeholder="https://..."
            value={frPhotoUrl}
            onChange={(e) => onFrPhotoUrlChange(e.target.value)}
          />

          <Button
            type="submit"
            variant="primary"
            fullWidth
            isLoading={isSubmittingFr}
            leftIcon={<Send />}
          >
            Submit Floor Request
          </Button>
        </form>
      </Card>

      <Card className="lg:col-span-7" padding="lg">
        <CardHeader
          title="Recent Floor Requests"
          subtitle="Material and support request status"
          icon={<Clock />}
          actions={
            <Button
              variant="secondary"
              size="xs"
              leftIcon={<RefreshCw />}
              isLoading={loadingDashboard}
              onClick={onRefresh}
            >
              Refresh
            </Button>
          }
        />

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code & Type</TableHead>
              <TableHead>Request Summary</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {requests.length === 0 ? (
              <TableEmpty
                colSpan={5}
                message="No active floor requests."
                icon={<Package />}
              />
            ) : (
              requests.map((r) => {
                const isFulfilled = r.status === "FULFILLED" || r.status === "RESOLVED";
                const isClosed = r.status === "CLOSED";
                const statusVariant = isClosed
                  ? "neutral"
                  : isFulfilled
                    ? "success"
                    : r.status === "IN_PROGRESS" || r.status === "ACKNOWLEDGED"
                      ? "info"
                      : "warning";

                return (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-mono tabular-nums font-bold text-stone-900 block">
                        {r.request_code || "FR"}
                      </span>
                      <span className="text-[10px] text-stone-500 uppercase font-semibold">
                        {r.type || "MATERIAL"} · {r.category || "NORMAL"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <p className="font-bold text-stone-900 text-xs">{r.title}</p>
                      {r.description && (
                        <p className="text-[11px] text-stone-500 line-clamp-1 mt-0.5">
                          {r.description}
                        </p>
                      )}
                      {(r.pr_number || r.auto_pr || r.pr_id) && (
                        <span className="inline-block mt-1 text-[10px] font-mono tabular-nums text-emerald-700 font-semibold">
                          Auto-PR: {r.pr_number || "PR-AUTO"}
                        </span>
                      )}
                      {r.fulfillment_notes && (
                        <p className="text-[10.5px] text-emerald-700 font-medium mt-0.5">
                          Fulfillment: {r.fulfillment_notes}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums whitespace-nowrap">
                      {r.qty_required ? `${r.qty_required} ${r.unit || "PCS"}` : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant} size="sm">
                        {r.status || "OPEN"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {isFulfilled && !isClosed ? (
                        <Button
                          variant="primary"
                          size="xs"
                          isLoading={closingFrId === r.id}
                          leftIcon={<CheckCircle2 />}
                          onClick={() => onCloseFloorRequest(r.id)}
                        >
                          Confirm Receipt
                        </Button>
                      ) : (
                        <span className="text-[11px] text-stone-400 font-mono">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

interface FleetStatusTabProps {
  machines: any[];
  onReportBreakdown: (machineId: string) => void;
}

export function FleetStatusTab({
  machines,
  onReportBreakdown,
}: FleetStatusTabProps) {
  const [fleetSearch, setFleetSearch] = useState("");
  const [fleetStatusFilter, setFleetStatusFilter] = useState("ALL");

  const filteredMachines = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    return machines.filter((m) => {
      const status = m.operational_status || "AVAILABLE";
      if (fleetStatusFilter !== "ALL" && status !== fleetStatusFilter) return false;
      if (!q) return true;
      return (
        String(m.item_code || "").toLowerCase().includes(q) ||
        String(m.name || "").toLowerCase().includes(q) ||
        String(m.machine_category || "").toLowerCase().includes(q)
      );
    });
  }, [machines, fleetSearch, fleetStatusFilter]);

  return (
    <Card padding="lg" className="space-y-4">
      <CardHeader
        title="Machine Fleet"
        subtitle="Real-time readiness and breakdown reporting"
        icon={<Activity />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              leftIcon={<Search />}
              placeholder="Search code or machine..."
              value={fleetSearch}
              onChange={(e) => setFleetSearch(e.target.value)}
              wrapperClassName="w-48 sm:w-60"
            />
            <Select
              value={fleetStatusFilter}
              onChange={(e) => setFleetStatusFilter(e.target.value)}
              wrapperClassName="w-36 sm:w-44"
              options={[
                { value: "ALL", label: "All Statuses" },
                { value: "AVAILABLE", label: "Available" },
                { value: "IN_USE", label: "In Use" },
                { value: "BROKEN", label: "Broken / Halted" },
              ]}
            />
          </div>
        }
      />

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Asset Code</TableHead>
            <TableHead>Machine / Equipment Name</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>Operational Status</TableHead>
            <TableHead className="text-right">Quick Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredMachines.length === 0 ? (
            <TableEmpty
              colSpan={5}
              message="No machines match the current filter."
              icon={<Cpu />}
            />
          ) : (
            filteredMachines.map((m) => {
              const status = m.operational_status || "AVAILABLE";
              const isBroken = status === "BROKEN";
              const isInUse = status === "IN_USE";
              const badgeVariant = isBroken ? "danger" : isInUse ? "info" : "success";

              return (
                <TableRow key={m.id}>
                  <TableCell className="font-mono tabular-nums font-bold text-stone-900 whitespace-nowrap">
                    {m.item_code || "MCH"}
                  </TableCell>
                  <TableCell className="font-bold text-stone-900">{m.name}</TableCell>
                  <TableCell className="text-xs text-stone-600 uppercase font-semibold">
                    {m.machine_category || "GENERAL"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={badgeVariant} size="sm" dot>
                      {status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {!isBroken ? (
                      <Button
                        variant="danger_soft"
                        size="xs"
                        leftIcon={<AlertTriangle />}
                        onClick={() => onReportBreakdown(String(m.id))}
                      >
                        Report Breakdown
                      </Button>
                    ) : (
                      <Badge variant="danger" size="sm">
                        Locked Down
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
