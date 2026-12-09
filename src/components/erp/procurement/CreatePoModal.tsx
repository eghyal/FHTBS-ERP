import React, { memo } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  AlertTriangle,
  RotateCcw,
  AlertCircle,
  Percent,
} from "lucide-react";
import { cn, formatIDR, formatIDRWithDecimals } from "@/utils/format";
import {
  calculateFinancialBreakdown,
} from "@/services/financialCalculationService";

interface CreatePoModalProps {
  isOpen: boolean;
  onClose: () => void;
  revisingPo: any;
  handleCancelPo: (id: string) => void;
  selectedPrItems: Set<string>;
  pendingPrs: any[];
  handleCreatePo: (e: React.FormEvent) => void;
  isFetchingSuppliers: boolean;
  sortedSuppliers: any[];
  poForm: any;
  setPoForm: React.Dispatch<React.SetStateAction<any>>;
  handleSelectSupplierInModal: (rec: any) => void;
  getSupplierTotalAndPrices: (
    sup: any,
    items: any[],
    customPrices?: Record<string, number>,
  ) => { total: number; breakdown: Record<string, number> };
  selectedItemsDetails: any[];
  validSuppliers: any[];
  handlePoTaxCategoryChange: (category: string) => void;
  isSubmitting: boolean;
  customItemPrices: Record<string, number>;
  setCustomItemPrices: React.Dispatch<React.SetStateAction<Record<string, number>>>;
}

export const CreatePoModal = memo(function CreatePoModal({
  isOpen,
  onClose,
  revisingPo,
  handleCancelPo,
  selectedPrItems,
  pendingPrs,
  handleCreatePo,
  isFetchingSuppliers,
  sortedSuppliers,
  poForm,
  setPoForm,
  handleSelectSupplierInModal,
  getSupplierTotalAndPrices,
  selectedItemsDetails,
  validSuppliers,
  handlePoTaxCategoryChange,
  isSubmitting,
  customItemPrices,
  setCustomItemPrices,
}: CreatePoModalProps) {
  const activeItems = revisingPo ? (revisingPo.items || []) : selectedItemsDetails;
  const selectedSupplier = validSuppliers.find((s) => s.id === poForm.supplier_id);
  const { total: currentDpp, breakdown: supplierBreakdown } = selectedSupplier
    ? getSupplierTotalAndPrices(selectedSupplier, activeItems, customItemPrices)
    : { total: 0, breakdown: {} };

  const missingPriceItems = activeItems.filter((p: any) => {
    const pId = p.pr_item_id || p.id;
    const custom = customItemPrices[pId] ?? customItemPrices[p.item_id];
    const unitPrice =
      custom && custom > 0
        ? custom
        : (supplierBreakdown[p.item_id] ?? (p.unit_price > 0 ? p.unit_price : 0));
    return !unitPrice || unitPrice <= 0;
  });

  const isSupplierBlocked = !revisingPo && !poForm.supplier_id;
  const hasMissingPrices = !revisingPo && Boolean(poForm.supplier_id) && missingPriceItems.length > 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="4xl"
      title={
        <div>
          <h3 className="text-lg font-bold text-stone-900">
            {revisingPo
              ? `Revise Purchase Order: ${revisingPo.po_number}`
              : "Generate Purchase Order"}
          </h3>
          <p className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mt-0.5">
            Supplier Procurement Batch
          </p>
        </div>
      }
    >
      {revisingPo && revisingPo.revision_note && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-sm mb-6 w-full -mt-2">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-bold text-rose-800 uppercase tracking-widest mb-1">
                Revision Requested by Manager
              </div>
              <div className="text-xs font-medium text-rose-700 leading-relaxed">
                "{revisingPo.revision_note}"
              </div>
            </div>
          </div>
          <Button
            variant="danger_soft"
            size="xs"
            type="button"
            className="shrink-0 whitespace-nowrap"
            onClick={() => {
              onClose();
              handleCancelPo(revisingPo.id);
            }}
          >
            <RotateCcw className="w-3.5 h-3.5 mr-1" /> Un-bulk / Cancel PO
          </Button>
        </div>
      )}

      <div className="px-5 py-4 bg-stone-50 border border-stone-200 rounded-xl mb-5">
        <div className="flex justify-between items-start mb-1.5">
          <div>
            <div className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mb-1.5">
              Bundling Summary
            </div>
            <div className="text-sm font-bold text-stone-900 leading-tight">
              Batch creation for{" "}
              <span className="text-stone-900 uppercase tracking-widest">
                {activeItems.length}{" "}
                items
              </span>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] text-stone-400 font-bold uppercase tracking-widest mb-1.5 text-right">
              Est. Aggregate Value
            </div>
            <div className="text-sm font-bold font-mono">
              {missingPriceItems.length > 0 ? (
                <div className="space-y-0.5">
                  <span className="text-amber-700 text-xs font-sans font-bold">
                    Incomplete Estimate
                  </span>
                  <div className="text-[10px] text-stone-500 font-sans">
                    {missingPriceItems.length} item(s) pending real unit price
                  </div>
                </div>
              ) : (
                <span className="text-emerald-600 font-mono">
                  {formatIDR(currentDpp)}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {revisingPo
            ? (revisingPo.pr_numbers || "")
                .split(", ")
                .map((prNum: string) => (
                  <span
                    key={prNum}
                    className="text-[9px] bg-stone-200/60 px-2 py-0.5 rounded text-stone-700 font-bold tracking-tight"
                  >
                    {prNum}
                  </span>
                ))
            : Array.from(
                new Set(
                  pendingPrs
                    .filter((p) => selectedPrItems.has(p.pr_item_id))
                    .map((p) => p.pr_number),
                ),
              ).map((prNum) => (
                <span
                  key={prNum}
                  className="text-[9px] bg-stone-200/60 px-2 py-0.5 rounded text-stone-700 font-bold tracking-tight"
                >
                  {prNum}
                </span>
              ))}
        </div>
      </div>

      <form onSubmit={handleCreatePo} className="space-y-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-mono font-bold text-stone-500 uppercase tracking-widest">
              Optimization Matrix
            </span>
          </div>
          <label className="block text-xs font-bold text-stone-900 uppercase tracking-wider mb-2">
            Vendor Proposals (Ranked by Matrix Score)
          </label>

          {isSupplierBlocked && (
            <div className="p-3.5 mb-3 bg-amber-50/90 border border-amber-300 rounded-xl flex items-start gap-3 text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
              <div className="text-xs space-y-0.5">
                <div className="font-bold uppercase tracking-wider text-[11px] text-amber-800">
                  PO Creation Blocked: Supplier Not Selected
                </div>
                <div className="text-[11px] text-stone-600 leading-relaxed">
                  In accordance with procurement policy, a PO cannot be generated without an active selected supplier. Please select a qualified vendor below to proceed.
                </div>
              </div>
            </div>
          )}

          {isFetchingSuppliers ? (
            <div className="py-8 text-center bg-stone-50 border border-stone-200 rounded-xl">
              <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-dashed border-stone-400 mr-2 align-middle"></span>
              <span className="text-[10px] text-stone-500 align-middle font-mono">
                Processing matrix algorithm scores...
              </span>
            </div>
          ) : sortedSuppliers.length === 0 ? (
            <div className="p-6 text-center bg-stone-50 border border-stone-200 rounded-xl">
              <AlertCircle className="w-5 h-5 text-stone-400 mx-auto mb-2" />
              <div className="text-[10px] font-bold text-stone-500 uppercase tracking-widest font-mono">
                No Active Suppliers Configured
              </div>
              <p className="text-[9px] text-stone-400 mt-1 font-sans">
                To configure recommendations, add supplier unit costs to
                catalog items under Master Data.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-2 scrollbar-thin">
              {sortedSuppliers.map((rec, index) => {
                const isSelected = poForm.supplier_id === rec.id;
                const { total } = getSupplierTotalAndPrices(
                  rec,
                  activeItems,
                  customItemPrices,
                );
                return (
                  <div
                    key={rec.id}
                    onClick={() => handleSelectSupplierInModal(rec)}
                    className={cn(
                      "p-3 rounded-xl border cursor-pointer transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 text-left relative overflow-hidden",
                      isSelected
                        ? "bg-white text-stone-900 border-stone-800 shadow-sm ring-1 ring-stone-800"
                        : "bg-white hover:bg-stone-50 border-stone-200 text-stone-600",
                    )}
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-stone-900">
                          {rec.name}
                        </span>
                        <span className="text-[9px] font-mono text-stone-400">
                          ({rec.code || "CODE"})
                        </span>
                        {index === 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[7px] font-bold tracking-widest bg-emerald-100 text-emerald-700 uppercase border border-emerald-200 font-mono">
                            Rank 1: Optimal Cost
                          </span>
                        )}
                        {(rec as any).compositeScore >= 80 && index > 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[7px] font-bold tracking-widest bg-stone-100 text-stone-600 uppercase border border-stone-200 font-mono">
                            Highly Compatible
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-2.5 pt-2.5 border-t border-stone-100 text-[9px] leading-none text-stone-500 font-mono">
                        <div>
                          <span className="block text-[7px] uppercase tracking-widest text-stone-400 font-sans mb-1 font-bold">
                            Catalog Compliance
                          </span>
                          <span className="font-bold text-stone-700">
                            {Math.round((rec as any).matchPercent)}% Catalog
                            Match
                          </span>{" "}
                          <span className="text-[8px] text-stone-400">
                            ({(rec as any).fulfilledCount}/
                            {(rec as any).totalItemsInBatch})
                          </span>
                        </div>
                        <div>
                          <span className="block text-[7px] uppercase tracking-widest text-stone-400 font-sans mb-1 font-bold">
                            Lead Time &amp; Preference
                          </span>
                          <span className="font-bold text-stone-700 font-mono tabular-nums">
                            ~{(rec as any).leadTimeDays ?? 4}wd Lead Time
                          </span>{" "}
                          <span
                            className={cn(
                              "text-[8px]",
                              Number((rec as any).preferredMatchCount || 0) > 0
                                ? "text-emerald-700 font-bold"
                                : "text-stone-400"
                            )}
                          >
                            {Number((rec as any).preferredMatchCount || 0) > 0
                              ? `· Preferred (${(rec as any).preferredMatchCount})`
                              : "· Standard"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[7px] uppercase tracking-widest text-stone-400 font-sans mb-1 font-bold">
                            QA On-Time Rate
                          </span>
                          <span className="font-bold text-stone-700">
                            {(rec as any).onTimeScore}% Performance
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="md:text-right flex md:flex-col justify-between items-center md:items-end shrink-0 md:pl-3 border-t md:border-t-0 md:border-l border-stone-100 p-1 md:p-0 font-mono">
                      <div>
                        <span className="block text-[7px] uppercase tracking-widest text-stone-400 font-bold mb-1 font-sans text-left md:text-right">
                          Index Coefficient
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold font-mono text-stone-800">
                            {(rec as any).compositeScore}
                          </span>
                          <div className="w-10 h-1 bg-stone-100 rounded-full overflow-hidden shrink-0 border border-stone-200">
                            <div
                              className="h-full rounded-full transition-all bg-stone-700"
                              style={{
                                width: `${(rec as any).compositeScore}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 leading-none text-left md:text-right">
                        <span className="block text-[7px] uppercase tracking-widest text-stone-400 font-bold mb-1 font-sans text-left md:text-right">
                          Est. Aggregate Cost
                        </span>
                        <div className="text-xs font-bold text-stone-900 font-mono">
                          {formatIDR(total)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {poForm.supplier_id && (
            <div className="mt-3 bg-stone-50 border border-stone-200/60 rounded-xl p-4 transition-all space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-[10px] text-stone-500 font-extrabold uppercase tracking-widest">
                  Selected Supplier Itemized Prices
                </div>
                {hasMissingPrices && (
                  <span className="text-[10px] text-rose-700 font-bold uppercase tracking-wider flex items-center gap-1 font-mono">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {missingPriceItems.length} Item(s) Require Real Price
                  </span>
                )}
              </div>

              {hasMissingPrices && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                    Real Price Quotation Required
                  </div>
                  <p className="text-[11px] text-rose-700 leading-relaxed">
                    Procurement policy strictly prohibits assumptions or dummy Rp 0 prices. Please enter the agreed vendor quotation price for the flagged items below before issuing the PO.
                  </p>
                </div>
              )}

              <div className="space-y-3 divide-y divide-stone-200/60">
                {activeItems.map((p: any) => {
                  const pId = p.pr_item_id || p.id;
                  const custom = customItemPrices[pId] ?? customItemPrices[p.item_id];
                  const catalogPrice = supplierBreakdown[p.item_id] ?? (p.unit_price > 0 ? p.unit_price : 0);
                  const effectivePrice = (custom && custom > 0) ? custom : catalogPrice;
                  const isUnpriced = !effectivePrice || effectivePrice <= 0;

                  return (
                    <div
                      key={pId}
                      className={cn(
                        "pt-2.5 first:pt-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs",
                        isUnpriced && "bg-amber-50/60 p-2.5 rounded-lg border border-amber-300"
                      )}
                    >
                      <div className="space-y-0.5">
                        <div className="text-stone-900 font-semibold flex items-center gap-2">
                          <span className="font-mono text-stone-600 text-xs">
                            {p.item_code}
                          </span>
                          <span>{p.item_name}</span>
                          <span className="font-mono text-stone-400 text-[10px]">
                            ({p.qty} {p.uom || "unit"})
                          </span>
                        </div>
                        {p.spec && (
                          <div className="text-[11px] text-stone-500 truncate max-w-md">
                            {p.spec}
                          </div>
                        )}
                        {isUnpriced && (
                          <div className="text-[10px] font-bold text-amber-700 uppercase tracking-wider flex items-center gap-1">
                            <AlertCircle className="w-3 h-3 text-amber-600" />
                            No Registered Price (Agreed Vendor Quote Required)
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                        {isUnpriced || custom !== undefined ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-stone-600 uppercase tracking-wider">
                              Unit Price:
                            </span>
                            <div className="relative">
                              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-stone-400">
                                Rp
                              </span>
                              <input
                                type="number"
                                min="1"
                                placeholder="Unit Price"
                                value={custom || ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const num = val === "" ? 0 : parseFloat(val);
                                  setCustomItemPrices((prev) => ({
                                    ...prev,
                                    [pId]: isNaN(num) ? 0 : num,
                                  }));
                                }}
                                className={cn(
                                  "w-36 pl-8 pr-2 py-1 text-xs font-mono font-bold bg-white border rounded focus:outline-none tabular-nums",
                                  isUnpriced
                                    ? "border-amber-400 focus:border-amber-600 ring-1 ring-amber-300"
                                    : "border-stone-300 focus:border-stone-900"
                                )}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="text-right">
                            <span className="font-mono font-bold text-stone-900 tabular-nums">
                              {formatIDR(effectivePrice)} / {p.uom || "unit"}
                            </span>
                            <span className="block text-[10px] text-stone-400 font-medium font-mono tabular-nums">
                              Subtotal: {formatIDR(p.qty * effectivePrice)}
                            </span>
                          </div>
                        )}

                        {effectivePrice > 0 && (custom !== undefined || isUnpriced) && (
                          <div className="text-right min-w-[100px]">
                            <span className="block text-[10px] text-stone-400 font-medium font-mono">
                              Subtotal:
                            </span>
                            <span className="font-mono font-bold text-stone-900 tabular-nums text-xs">
                              {formatIDR(p.qty * effectivePrice)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Supplier Tax Profile & Payment Terms */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Input
              label="Supplier Tax ID"
              type="text"
              value={poForm.supplier_npwp}
              onChange={(e) =>
                setPoForm({ ...poForm, supplier_npwp: e.target.value })
              }
              placeholder="e.g., 01.234.567.8-901.000 / 16 Digits"
              className="font-mono tabular-nums"
            />
          </div>

          <div>
            <Select
              label="Payment Terms"
              value={poForm.payment_terms}
              onChange={(e) =>
                setPoForm({ ...poForm, payment_terms: e.target.value })
              }
            >
              <option value="Cash Before Delivery (CBD)">Cash Before Delivery (CBD)</option>
              <option value="Cash on Delivery (COD)">Cash on Delivery (COD)</option>
              <option value="Net 7 Days">Net 7 Days</option>
              <option value="Net 14 Days">Net 14 Days</option>
              <option value="Net 30 Days">Net 30 Days</option>
              <option value="Net 45 Days">Net 45 Days</option>
              <option value="Net 60 Days">Net 60 Days</option>
              <option value="Net 90 Days">Net 90 Days</option>
              <option value="Custom">Custom Payment Terms...</option>
            </Select>
            {poForm.payment_terms === "Custom" && (
              <div className="mt-2">
                <Input
                  type="text"
                  value={poForm.custom_payment_terms}
                  onChange={(e) =>
                    setPoForm({ ...poForm, custom_payment_terms: e.target.value })
                  }
                  placeholder="Enter custom payment terms..."
                />
              </div>
            )}
          </div>
        </div>

        {/* Tax Configuration Section */}
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-stone-900 uppercase tracking-wider flex items-center gap-1.5">
              <Percent className="w-3.5 h-3.5 text-stone-600" />
              Tax Configuration &amp; Schemes
            </label>
            <span className="text-[9px] font-mono bg-stone-200 text-stone-700 font-bold px-2 py-0.5 rounded uppercase">
              STATUTORY TAX
            </span>
          </div>

          {/* Scheme Selector */}
          <div>
            <Select
              label="Tax Scheme"
              value={poForm.tax_category}
              onChange={(e) => handlePoTaxCategoryChange(e.target.value)}
            >
              <option value="GOODS_DPP_LAIN">
                Goods: VAT 12% (Adjusted Base 11/12)
              </option>
              <option value="SERVICES_DPP_LAIN">
                Services: VAT 12% (Adjusted Base 11/12) + Withholding Tax (2%)
              </option>
              <option value="NON_PKP">
                Tax-Exempt: VAT 0% &amp; No Withholding Tax
              </option>
              <option value="CUSTOM">
                Custom: Manual VAT &amp; WHT Rates
              </option>
            </Select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="flex flex-col justify-end">
              <Input
                label="VAT Rate (%)"
                type="number"
                value={poForm.ppn_rate}
                onChange={(e) => setPoForm({ ...poForm, ppn_rate: e.target.value })}
                className="font-mono font-bold tabular-nums bg-white"
                placeholder="12"
              />
            </div>

            <div className="flex flex-col justify-end">
              <Input
                label="Withholding Tax Rate (%)"
                type="number"
                value={poForm.pph_rate}
                onChange={(e) => setPoForm({ ...poForm, pph_rate: e.target.value })}
                className="font-mono font-bold tabular-nums bg-white"
                placeholder="0"
              />
            </div>

            <div className="flex flex-col justify-end">
              <Input
                label="Rounding Factor (IDR)"
                type="number"
                step="any"
                value={poForm.rounding_factor ?? 0}
                onChange={(e) =>
                  setPoForm({
                    ...poForm,
                    rounding_factor: e.target.value === "" ? "" : Number(e.target.value),
                  })
                }
                className="font-mono font-bold tabular-nums bg-white"
                placeholder="0"
              />
            </div>
          </div>

          {/* Live Calculation Summary */}
          {poForm.supplier_id && (
            <div className="pt-2 border-t border-stone-200 font-mono text-xs space-y-1">
              {(() => {
                const sup = validSuppliers.find((s) => s.id === poForm.supplier_id);
                const { total: calculatedDpp } = sup
                  ? getSupplierTotalAndPrices(
                      sup,
                      activeItems,
                      customItemPrices,
                    )
                  : { total: 0 };

                const breakdown = calculateFinancialBreakdown({
                  grossAmount: calculatedDpp,
                  taxScheme: poForm.tax_scheme,
                  taxRate: parseFloat(poForm.ppn_rate) || 0,
                  pphRate: parseFloat(poForm.pph_rate) || 0,
                  roundingFactor: Number(poForm.rounding_factor) || 0,
                });

                return (
                  <div className="bg-white p-3 rounded-lg border border-stone-200 space-y-1.5 text-right">
                    <div className="flex justify-between text-stone-600">
                      <span>Taxable Base (Net):</span>
                      <span className="font-bold">{formatIDR(breakdown.dpp)}</span>
                    </div>

                    {breakdown.isDppNilaiLain && (
                      <div className="flex justify-between text-stone-500 bg-stone-50 px-2 py-0.5 rounded text-[10px]">
                        <span>Adjusted Tax Base (11/12):</span>
                        <span className="font-bold text-stone-700">
                          {formatIDRWithDecimals(breakdown.dppNilaiLain, 2)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between text-emerald-700 font-bold">
                      <span>
                        VAT ({breakdown.isDppNilaiLain ? `12%` : `${breakdown.taxRate}%`}):
                      </span>
                      <span>+ {formatIDR(breakdown.ppnAmount)}</span>
                    </div>

                    {breakdown.roundingFactor !== 0 && (
                      <div className="flex justify-between text-stone-500 font-medium text-xs">
                        <span>Rounding Adjustment:</span>
                        <span className="font-mono">
                          {breakdown.roundingFactor > 0 ? "+" : ""}
                          {formatIDR(breakdown.roundingFactor)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between text-stone-900 border-t border-stone-200 pt-1 text-xs font-black">
                      <span>ESTIMATED PO TOTAL:</span>
                      <span className="text-stone-900">{formatIDR(breakdown.grandTotal)}</span>
                    </div>

                    {breakdown.pphRate > 0 && (
                      <div className="mt-2 p-2 bg-stone-50 border border-stone-200 rounded text-xs space-y-1">
                        <div className="flex justify-between text-stone-600">
                          <span>Withholding Tax ({breakdown.pphRate}%):</span>
                          <span className="font-bold text-rose-600">- {formatIDR(breakdown.pphAmount)}</span>
                        </div>
                        <div className="flex justify-between text-stone-900 font-black border-t border-stone-200 pt-1">
                          <span>Estimated Net Payable:</span>
                          <span className="text-emerald-700">{formatIDR(breakdown.netPayable)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        <div>
          <Select
            label="Urgency Level"
            value={poForm.urgency}
            onChange={(e) =>
              setPoForm({ ...poForm, urgency: e.target.value as any })
            }
          >
            <option value="NORMAL">Normal</option>
            <option value="URGENT">Urgent</option>
            <option value="CRITICAL">Critical</option>
          </Select>
          <p className="mt-2 text-[10px] text-emerald-600 font-bold uppercase tracking-wider">
            Note: Expected delivery date will be inherited from the selected
            PR items.
          </p>
        </div>

        <div className="pt-4 flex flex-wrap justify-between items-center gap-3 mt-4 border-t border-stone-200">
          {revisingPo ? (
            <Button
              variant="danger_soft"
              type="button"
              onClick={() => {
                onClose();
                handleCancelPo(revisingPo.id);
              }}
            >
              <RotateCcw className="w-4 h-4 mr-1.5" /> Un-bulk & Reset to PR Items
            </Button>
          ) : (
            <div></div>
          )}
          <div className="flex flex-wrap gap-3 ml-auto">
            <Button
              variant="secondary"
              type="button"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || isSupplierBlocked || hasMissingPrices}
              title={
                isSupplierBlocked
                  ? "Please select a supplier first"
                  : hasMissingPrices
                    ? "Enter registered prices for all items before issuing PO"
                    : "Issue Purchase Order"
              }
            >
              {isSubmitting
                ? "Processing..."
                : isSupplierBlocked
                  ? "Select Supplier First"
                  : hasMissingPrices
                    ? "Fill Required Prices"
                    : revisingPo
                      ? "Save PO Revision"
                      : "Issue PO"}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
});
