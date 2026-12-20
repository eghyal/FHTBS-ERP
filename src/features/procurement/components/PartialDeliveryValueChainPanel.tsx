import React, { useState, useEffect, useCallback } from "react";
import {
  PackageCheck,
  Truck,
  Receipt,
  Layers,
  CheckCircle2,
  ArrowRight,
  RefreshCw,
  FileCheck2,
  Building2,
  Calendar,
  AlertTriangle,
} from "lucide-react";
import { formatIDR } from "@/utils/format";
import { useAuth } from "@/shared/contexts/AuthContext";
import { canViewDocFinancials } from "@/utils/rbacFinancials";
import { ConfidentialBadge } from "@/shared/components/ConfidentialBadge";
import { Button } from "@/shared/ui/Button";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/shared/ui/Table";
import { useToast } from "@/shared/contexts/ToastContext";

interface PartialDeliveryWaveRow {
  wave_id: string;
  wave_number: number;
  wave_name: string;
  station_focus: string;
  wot_lot_range: string;
  wot_batch_ratio: number;
  material_status: string;
  target_order_date: string;
  target_arrival_date: string;
  production_need_date: string;
  target_fg_delivery_date: string;
  target_fg_lot_qty: number;
  estimated_material_cost: number;
  estimated_billing_value: number;
  stage: "MATERIAL_WAVE" | "FG_RELEASED" | "DO_DELIVERED" | "INVOICED";
  fg_delivery_status?: string | null;
  fgr_id: string | null;
  fgr_number: string | null;
  fgr_qty: number;
  fgr_status: string | null;
  fgr_created_at: string | null;
  linked_dn_id: string | null;
  linked_dn_number: string | null;
  dn_status: string | null;
  dn_delivered_at: string | null;
  dn_is_legacy_quarantined?: boolean;
  dn_legacy_audit_status?: string | null;
  linked_ci_id: string | null;
  linked_ci_number: string | null;
  ci_amount: number;
  ci_status: string | null;
  ci_billing_mode: string | null;
}

interface PartialDeliveryChainResponse {
  plan_id: string;
  plan_code: string;
  project_id: string;
  project_name: string;
  customer_id: string;
  customer_name: string;
  spk_number: string | null;
  master_pr_id: string | null;
  master_pr_number: string | null;
  wot_header: {
    id: string;
    wot_number: string;
    total_lots: number;
    lot_size: number;
    status: string;
  } | null;
  summary: {
    total_waves: number;
    fg_released_waves: number;
    do_delivered_waves: number;
    invoiced_waves: number;
    ready_for_consolidated_invoice_count: number;
    legacy_quarantined_count?: number;
    total_fg_units_planned: number;
    total_fg_units_delivered: number;
    total_project_contract_value: number;
    total_invoiced_value: number;
  };
  waves: PartialDeliveryWaveRow[];
}

interface PartialDeliveryValueChainPanelProps {
  planId: string;
  selectedWaveNumbers?: number[];
  onDataUpdated?: () => void;
}

export const PartialDeliveryValueChainPanel: React.FC<
  PartialDeliveryValueChainPanelProps
> = ({ planId, selectedWaveNumbers = [], onDataUpdated }) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canSeeFinancials = canViewDocFinancials(user, "PO");

  const [chainData, setChainData] =
    useState<PartialDeliveryChainResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [selectedDoWaveIds, setSelectedDoWaveIds] = useState<string[]>([]);
  const [billingModeFilter, setBillingModeFilter] = useState<
    "FLEXIBLE_PER_DO" | "CONSOLIDATED_MULTI_DO"
  >("FLEXIBLE_PER_DO");

  const fetchChainData = useCallback(async () => {
    if (!planId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/purchasing/procurement-plans/${planId}/partial-delivery-chain`,
        {
          headers: {
            "x-user-role": user?.role || "ADMIN",
            "x-user-email": user?.email || "system@erp.local",
          },
        },
      );
      if (!res.ok) throw new Error("Failed to load WOT Partial Delivery chain");
      const data = (await res.json()) as PartialDeliveryChainResponse;
      setChainData(data);

      // Default select only billable, non-quarantined DO_DELIVERED waves for consolidated billing
      const uninvoicedDoIds = (data.waves || [])
        .filter(
          (w) =>
            w.stage === "DO_DELIVERED" &&
            !w.linked_ci_id &&
            !w.dn_is_legacy_quarantined &&
            ["IN_DELIVERY", "DELIVERED", "PARTIAL_ACCEPTED"].includes(
              String(w.dn_status || "").toUpperCase(),
            ),
        )
        .map((w) => w.wave_id);
      setSelectedDoWaveIds(uninvoicedDoIds);
    } catch (err: any) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [planId, user?.role, user?.email]);

  useEffect(() => {
    fetchChainData();
  }, [fetchChainData]);

  const handleRequestQcReview = async (wave: PartialDeliveryWaveRow) => {
    const key = `qc-${wave.wave_id}`;
    setBusyActionKey(key);
    try {
      const res = await fetch(
        `/api/purchasing/procurement-plans/${planId}/waves/${wave.wave_id}/request-qc-review`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-role": user?.role || "PPIC",
            "x-user-email": user?.email || user?.username || "ppic@erp.local",
          },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to request QC Review");
      showToast(
        data.message ||
          `QC Review handoff sent for Wave #${wave.wave_number}.`,
        "success",
      );
      await fetchChainData();
      onDataUpdated?.();
    } catch (err: any) {
      showToast(
        err.message || "Could not request QC Review",
        "error",
      );
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleRequestShipment = async (wave: PartialDeliveryWaveRow) => {
    const key = `ship-${wave.wave_id}`;
    setBusyActionKey(key);
    try {
      const res = await fetch(
        `/api/purchasing/procurement-plans/${planId}/waves/${wave.wave_id}/request-shipment`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-role": user?.role || "PPIC",
            "x-user-email": user?.email || user?.username || "ppic@erp.local",
          },
          body: JSON.stringify({}),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to request Shipment handoff");
      showToast(
        data.message ||
          `Shipment handoff sent to Sales Deliveries for Wave #${wave.wave_number}.`,
        "success",
      );
      await fetchChainData();
      onDataUpdated?.();
    } catch (err: any) {
      showToast(
        err.message || "Could not request Shipment handoff",
        "error",
      );
    } finally {
      setBusyActionKey(null);
    }
  };

  if (loading && !chainData) {
    return (
      <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl p-6 text-center text-xs text-stone-500">
        Loading WOT Partial Delivery &amp; Customer Billing Value Chain...
      </div>
    );
  }

  if (!chainData) return null;

  const { summary, waves } = chainData;
  const displayedWaves =
    selectedWaveNumbers.length > 0
      ? waves.filter((w) => selectedWaveNumbers.includes(w.wave_number))
      : waves;

  const toggleSelectDoWave = (waveId: string) => {
    setSelectedDoWaveIds((prev) =>
      prev.includes(waveId)
        ? prev.filter((id) => id !== waveId)
        : [...prev, waveId],
    );
  };

  const selectedWavesForConsolidatedBilling = waves.filter(
    (w) =>
      selectedDoWaveIds.includes(w.wave_id) &&
      w.stage === "DO_DELIVERED" &&
      !w.linked_ci_id &&
      !w.dn_is_legacy_quarantined,
  );
  const consolidatedPreviewValue = selectedWavesForConsolidatedBilling.reduce(
    (s, w) => s + Number(w.estimated_billing_value || 0),
    0,
  );
  const legacyQuarantinedCount = Number(summary.legacy_quarantined_count || 0);

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800 rounded-2xl overflow-hidden shadow-2xs space-y-0">
      {/* Top Strategy Header */}
      <div className="px-4 py-3.5 bg-stone-50/70 dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-100 dark:bg-stone-800 text-stone-800 dark:text-stone-200 border border-stone-200 dark:border-stone-700 text-[11px] font-mono font-bold uppercase">
              Large-Lot Partial Delivery Strategy
            </span>
            <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
              End-to-End WOT Lot Fulfillment: Procurement Wave → QC FG Batch →
              Partial DO → Flexible Customer Invoicing
            </h3>
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Deliver finished goods partially per completed WOT Lot batch to
            accelerate customer handover and cash collection—either billed
            immediately per Partial DO or consolidated across multiple DOs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Billing Strategy Mode Selector */}
          <SegmentedTabs
            size="sm"
            activeId={billingModeFilter}
            onChange={(val) =>
              setBillingModeFilter(val as "FLEXIBLE_PER_DO" | "CONSOLIDATED_MULTI_DO")
            }
            items={[
              {
                id: "FLEXIBLE_PER_DO",
                label: "Tagih per DO Parsial",
              },
              {
                id: "CONSOLIDATED_MULTI_DO",
                label: "Gabung Multi-DO di Akhir",
                badge: summary.ready_for_consolidated_invoice_count,
              },
            ]}
          />

          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={fetchChainData}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh Chain
          </Button>
        </div>
      </div>

      {/* 4-Stage Value Chain KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-stone-200 dark:divide-stone-800 border-b border-stone-200 dark:border-stone-800 bg-stone-50/50 dark:bg-stone-900/40">
        <div className="px-4 py-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-500">
            <span>1. Procurement Waves</span>
            <Layers className="w-3.5 h-3.5 text-stone-400" />
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            {summary.total_waves} Waves ·{" "}
            {chainData.wot_header
              ? `${chainData.wot_header.total_lots} WOT Lots`
              : `${summary.total_fg_units_planned} SET`}
          </div>
          <div className="text-[11px] text-stone-500 font-mono">
            Master PR: {chainData.master_pr_number || "Auto-Routed"}
          </div>
        </div>

        <div className="px-4 py-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            <span>2. QC Released FG Batches</span>
            <PackageCheck className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            {summary.fg_released_waves} / {summary.total_waves} Batches Ready
          </div>
          <div className="text-[11px] text-stone-500 font-mono">
            Target Output: {summary.total_fg_units_planned} SET Finished Goods
          </div>
        </div>

        <div className="px-4 py-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-700 dark:text-stone-300">
            <span>3. Partial Delivery Orders (DO)</span>
            <Truck className="w-3.5 h-3.5 text-stone-600 dark:text-stone-400" />
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            {summary.do_delivered_waves} / {summary.total_waves} Partial DOs
          </div>
          <div className="text-[11px] text-stone-500 font-mono">
            Delivered: {summary.total_fg_units_delivered} /{" "}
            {summary.total_fg_units_planned} SET ({chainData.customer_name})
          </div>
        </div>

        <div className="px-4 py-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            <span>4. Customer Invoicing</span>
            <Receipt className="w-3.5 h-3.5 text-amber-600" />
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-stone-900 dark:text-stone-100">
            {summary.invoiced_waves} / {summary.total_waves} Waves Billed
          </div>
          <div className="text-[11px] text-stone-500 font-mono tabular-nums flex items-center gap-1.5 flex-wrap">
            <span>Billed:</span>
            {canSeeFinancials ? (
              <span>{formatIDR(summary.total_invoiced_value)}</span>
            ) : (
              <ConfidentialBadge />
            )}
            <span>/</span>
            {canSeeFinancials ? (
              <span>{formatIDR(summary.total_project_contract_value)}</span>
            ) : (
              <ConfidentialBadge />
            )}
          </div>
        </div>
      </div>

      {/* Legacy Quarantine Alert Banner */}
      {legacyQuarantinedCount > 0 && (
        <div className="px-4 py-3 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-900 flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">
              {legacyQuarantinedCount} Legacy Delivery Note(s) Quarantined:
            </span>{" "}
            Unverified legacy deliveries without physical WOT/FG/POD evidence are held in the Legacy Audit Review Queue and blocked from AR billing and dunning.
          </div>
        </div>
      )}

      {/* Consolidated Multi-DO Billing Guidance Bar (read-only handoff to Finance/Sales AR) */}
      {(billingModeFilter === "CONSOLIDATED_MULTI_DO" ||
        selectedWavesForConsolidatedBilling.length > 1) && (
        <div className="px-4 py-3 bg-stone-50 dark:bg-stone-800/50 border-b border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-4 h-4 text-stone-700 dark:text-stone-300 shrink-0" />
            <div className="text-xs">
              <span className="font-bold text-stone-900 dark:text-stone-100">
                Ready for Sales / Finance Invoicing:
              </span>{" "}
              <span className="text-stone-700 dark:text-stone-300 font-mono">
                {selectedWavesForConsolidatedBilling.length} Dispatched DO(s) Eligible
              </span>
              {canSeeFinancials && selectedWavesForConsolidatedBilling.length > 0 && (
                <span className="ml-2 font-mono font-bold text-stone-900 dark:text-stone-100">
                  · Est. DPP {formatIDR(consolidatedPreviewValue)} (+PPN)
                </span>
              )}
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-[11px] font-mono font-semibold text-stone-700 dark:text-stone-300">
            <Receipt className="w-3.5 h-3.5 text-amber-600" />
            <span>Issue Invoices via Sales Invoices / AR Entitlements</span>
          </span>
        </div>
      )}

      {/* Per-Wave / Per-WOT Lot Batch End-to-End Matrix Table */}
      <Table unbordered className="min-w-[960px]">
        <TableHeader>
          <TableRow hoverable={false}>
            <TableHead className="w-8 text-center">
              <input
                type="checkbox"
                checked={
                  selectedWavesForConsolidatedBilling.length > 0 &&
                  selectedWavesForConsolidatedBilling.length ===
                    waves.filter((w) => w.stage === "DO_DELIVERED").length
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    setSelectedDoWaveIds(
                      waves
                        .filter((w) => w.stage === "DO_DELIVERED" && !w.linked_ci_id)
                        .map((w) => w.wave_id),
                    );
                  } else {
                    setSelectedDoWaveIds([]);
                  }
                }}
                className="w-3.5 h-3.5 rounded border-stone-300 accent-stone-900 dark:accent-stone-200 cursor-pointer"
                title="Select delivered DOs for Consolidated Invoicing"
              />
            </TableHead>
            <TableHead>Wave &amp; WOT Lot Batch</TableHead>
            <TableHead>1. Material Wave Arrival</TableHead>
            <TableHead>2. WOT Final QC &amp; FG Batch</TableHead>
            <TableHead>3. Partial Delivery (Surat Jalan)</TableHead>
            <TableHead>4. Flexible Customer Invoice</TableHead>
            <TableHead className="text-right">Next Value-Chain Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {displayedWaves.map((w) => {
            const isDoSelectable =
              w.stage === "DO_DELIVERED" &&
              !w.linked_ci_id &&
              !w.dn_is_legacy_quarantined;
            const isChecked = selectedDoWaveIds.includes(w.wave_id);

            return (
              <TableRow key={w.wave_id}>
                <TableCell className="text-center">
                  <input
                    type="checkbox"
                    disabled={!isDoSelectable}
                    checked={isDoSelectable && isChecked}
                    onChange={() => toggleSelectDoWave(w.wave_id)}
                    className="w-3.5 h-3.5 rounded border-stone-300 accent-stone-900 dark:accent-stone-200 disabled:opacity-30 cursor-pointer"
                  />
                </TableCell>

                {/* Wave & WOT Lot Batch */}
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900">
                      W{w.wave_number}
                    </span>
                    <div>
                      <div className="font-bold text-stone-900 dark:text-stone-100">
                        {w.wot_lot_range} · {w.target_fg_lot_qty} SET FG
                      </div>
                      <div className="text-[11px] text-stone-500">
                        {w.station_focus} ({Math.round(w.wot_batch_ratio * 100)}%
                        Contract Share)
                      </div>
                    </div>
                  </div>
                </TableCell>

                {/* Stage 1: Material Wave */}
                <TableCell className="font-mono text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-stone-100 dark:bg-stone-800 border border-stone-300 dark:border-stone-700 font-bold text-stone-800 dark:text-stone-200 text-[11px]">
                      {w.material_status}
                    </span>
                    <ArrowRight className="w-3 h-3 text-stone-400" />
                    <span className="text-stone-700 dark:text-stone-300">
                      Arr: {w.target_arrival_date}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">
                    BOP Need: {w.production_need_date}
                  </div>
                </TableCell>

                {/* Stage 2: WOT Final QC & FG Release */}
                <TableCell className="font-mono text-[11px]">
                  {w.fgr_number ? (
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-[11px]">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        <span>{w.fgr_number}</span>
                      </div>
                      <div className="text-[11px] text-stone-500">
                        Released: {w.fgr_qty} SET · WAREHOUSE_FG_1
                      </div>
                    </div>
                  ) : (
                    <div className="text-stone-400">
                      <div className="flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>Target FG: {w.target_fg_delivery_date}</span>
                      </div>
                      <span className="text-[11px]">
                        Awaiting WOT Lot QC Release
                      </span>
                    </div>
                  )}
                </TableCell>

                {/* Stage 3: Partial DO */}
                <TableCell className="font-mono text-[11px]">
                  {w.linked_dn_number ? (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-stone-100 dark:bg-stone-800 text-stone-800 dark:text-stone-200 border border-stone-300 dark:border-stone-700 font-bold text-[11px]">
                          <Truck className="w-3 h-3 text-stone-600 dark:text-stone-300" />
                          <span>{w.linked_dn_number}</span>
                        </div>
                        {w.dn_status && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-stone-50 text-stone-600 border border-stone-200">
                            {w.dn_status}
                          </span>
                        )}
                      </div>
                      {w.dn_is_legacy_quarantined && (
                        <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Legacy Quarantined</span>
                        </div>
                      )}
                      <div className="text-[11px] text-stone-500 flex items-center gap-1">
                        <Building2 className="w-3 h-3" />
                        <span className="truncate max-w-[140px]">
                          {chainData.customer_name}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <span className="text-stone-400 text-[11px]">
                      Not Shipped Yet
                    </span>
                  )}
                </TableCell>

                {/* Stage 4: Customer Invoice */}
                <TableCell className="font-mono text-[11px]">
                  {w.linked_ci_number ? (
                    <div className="space-y-0.5">
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-bold text-[11px]">
                        <Receipt className="w-3 h-3 text-amber-600" />
                        <span>{w.linked_ci_number}</span>
                      </div>
                      <div className="text-[11px] text-stone-600 dark:text-stone-400">
                        {w.ci_billing_mode === "CONSOLIDATED_DO"
                          ? "Consolidated Multi-DO"
                          : "Single DO Invoice"}{" "}
                        ·{" "}
                        {canSeeFinancials
                          ? formatIDR(
                              w.ci_amount || w.estimated_billing_value,
                            )
                          : <ConfidentialBadge />}
                      </div>
                    </div>
                  ) : (
                    <div className="text-stone-500">
                      <div>
                        Est. Billing:{" "}
                        <strong className="text-stone-800 dark:text-stone-200">
                          {canSeeFinancials ? (
                            formatIDR(w.estimated_billing_value)
                          ) : (
                            <ConfidentialBadge />
                          )}
                        </strong>
                      </div>
                      <span className="text-[11px] text-stone-400">
                        {w.linked_dn_id
                          ? "Ready for Per-DO or Consolidated Invoice"
                          : "Deliver Partial DO first"}
                      </span>
                    </div>
                  )}
                </TableCell>

                {/* Action Column (Non-fabricating Handoffs Only) */}
                <TableCell className="text-right">
                  <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                    {w.stage === "MATERIAL_WAVE" && (
                      <>
                        {w.fg_delivery_status === "QC_REVIEW_REQUESTED" && (
                          <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[10px] font-bold">
                            QC Review Pending
                          </span>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          isLoading={busyActionKey === `qc-${w.wave_id}`}
                          onClick={() => handleRequestQcReview(w)}
                          leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
                        >
                          Request QC Review
                        </Button>
                      </>
                    )}

                    {w.stage === "FG_RELEASED" && (
                      <>
                        {w.fg_delivery_status === "SHIPMENT_REQUESTED" && (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[10px] font-bold">
                            Sent to Sales Deliveries
                          </span>
                        )}
                        <Button
                          type="button"
                          size="xs"
                          variant="primary"
                          isLoading={busyActionKey === `ship-${w.wave_id}`}
                          onClick={() => handleRequestShipment(w)}
                          leftIcon={<Truck className="w-3.5 h-3.5" />}
                        >
                          Request Shipment
                        </Button>
                      </>
                    )}

                    {w.stage === "DO_DELIVERED" && !w.dn_is_legacy_quarantined && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-stone-100 text-stone-700 border border-stone-200 font-mono text-[11px] font-bold">
                        <Receipt className="w-3.5 h-3.5 text-amber-600" />
                        <span>Bill in Sales / AR</span>
                      </span>
                    )}

                    {w.stage === "DO_DELIVERED" && w.dn_is_legacy_quarantined && (
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono text-[11px] font-bold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Review Legacy Queue</span>
                      </span>
                    )}

                    {w.stage === "INVOICED" && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[11px] font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Completed &amp; Billed</span>
                      </span>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};
