import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Modal } from "@/components/ui/Modal";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import {
  Landmark,
  Plus,
  Trash2,
  FileText,
  Calendar,
  AlertTriangle,
  AlertCircle,
  CreditCard,
  ShieldCheck,
  Search,
  Package,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import {
  formatIDR,
  formatNumberWithDots,
  formatIDRWithDecimals,
  cn,
  isFinishGoodItem,
} from "@/utils/format";
import { Button } from "@/components/ui/Button";
import { calculateFinancialBreakdown, TaxScheme } from "@/services/financialCalculationService";
import { BomRegistrySearchModal } from "@/components/erp/production/modals/BomSearchModal";
import {
  QuotationItemAutocomplete,
  type QuotationCatalogItem,
} from "@/components/erp/sales/QuotationItemAutocomplete";

interface CreateQuotationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (quotation: any) => void;
  revisingData?: any;
  initialCustomerId?: string;
  initialSettlementType?: "IMMEDIATE" | "CREDIT_TERM";
  onOpenReceipt?: (data: any) => void;
}

export const CreateQuotationModal: React.FC<CreateQuotationModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  revisingData,
  initialCustomerId,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  // Form States - Strictly B2B Corporate Project Quotation
  const [customers, setCustomers] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [quotationTitle, setQuotationTitle] = useState("");
  const [validityDays, setValidityDays] = useState("20");
  const [paymentTerms, setPaymentTerms] = useState("Net 30 Days");
  const [customPaymentTerms, setCustomPaymentTerms] = useState("");
  const [remarks, setRemarks] = useState("");
  const [taxCategory, setTaxCategory] = useState("GOODS_DPP_LAIN");
  const [taxRate, setTaxRate] = useState("12");
  const [pphRate, setPphRate] = useState("0");
  const [taxScheme, setTaxScheme] = useState<TaxScheme>("DPP_NILAI_LAIN");
  const [discountRate, setDiscountRate] = useState("0");

  // Finished Goods Catalog for Warehouse Inventory Lookup (Strict BOM-Style Linkage)
  const [catalogItems, setCatalogItems] = useState<QuotationCatalogItem[]>([]);
  const [searchModal, setSearchModal] = useState<{
    isOpen: boolean;
    rowIndex: number | null;
  }>({ isOpen: false, rowIndex: null });
  const [searchTerm, setSearchTerm] = useState("");

  // Line Items with registered warehouse Finished Good linkage
  const [items, setItems] = useState<
    {
      item_code: string;
      title: string;
      dimension?: string;
      spec?: string;
      qty: string;
      uom: string;
      price: string;
      item_id?: string;
      available_qty?: number;
      material_cost?: number;
      ref_price?: number;
    }[]
  >([{ item_code: "", title: "", qty: "1", uom: "Unit", price: "", item_id: "" }]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId),
    [customers, customerId],
  );

  // Strictly filtered Finished Goods catalog (matching isFinishGoodItem SSOT)
  const fgCatalogItems = useMemo(
    () => catalogItems.filter((c) => isFinishGoodItem(c)),
    [catalogItems],
  );

  // Live filtered results for the BomRegistrySearchModal (instant browse + keyword filter)
  const modalSearchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = !q
      ? fgCatalogItems
      : fgCatalogItems.filter((item) => {
          const code = String(item.item_code || "").toLowerCase();
          const name = String(item.name || "").toLowerCase();
          const dim = String(item.dimension || "").toLowerCase();
          const spec = String(item.spec || "").toLowerCase();
          return (
            code.includes(q) ||
            name.includes(q) ||
            dim.includes(q) ||
            spec.includes(q)
          );
        });
    return list.slice(0, 60).map((item) => ({
      ...item,
      ssot_unit_price: Number(item.selling_price || item.unit_price || item.price || 0),
      free_stock: Number(item.available_qty ?? item.free_stock ?? 0),
    }));
  }, [fgCatalogItems, searchTerm]);

  const alreadySelectedIds = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => {
      if (it.item_id) set.add(it.item_id);
    });
    return set;
  }, [items]);

  // Derive amounts directly using Centralized Financial Precision Engine
  const breakdown = useMemo(
    () =>
      calculateFinancialBreakdown({
        items: items.map((i) => ({
          qty: parseFloat(i.qty) || 0,
          unit_price: parseFloat(i.price) || 0,
        })),
        discountRate: parseFloat(discountRate) || 0,
        taxRate: parseFloat(taxRate) || 0,
        pphRate: parseFloat(pphRate) || 0,
        taxScheme: taxScheme,
      }),
    [items, discountRate, taxRate, pphRate, taxScheme],
  );

  const subtotalAmount = breakdown.grossAmount;
  const discountAmount = breakdown.discountAmount;
  const ppnTaxAmount = breakdown.ppnAmount;
  const netEarnings = breakdown.grandTotal;

  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);

  // Query Finished Goods strictly for warehouse inventory linkage, with /api/items fallback
  const fetchWarehouseCatalog = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setIsRefreshingCatalog(true);
        const res = await apiFetch(
          "/api/sales/retail-catalog?type=FINISHED",
          {},
          user?.username,
        );
        const primaryList = Array.isArray(res.data?.data)
          ? res.data.data
          : Array.isArray(res.data)
            ? res.data
            : [];

        if (res.ok && primaryList.length > 0) {
          setCatalogItems(primaryList);
          return;
        }

        // Fallback to Master Items SSOT (/api/items) filtered for Finished Goods
        const fallbackRes = await apiFetch("/api/items", {}, user?.username);
        const fallbackList = Array.isArray(fallbackRes.data)
          ? fallbackRes.data
          : Array.isArray(fallbackRes.data?.data)
            ? fallbackRes.data.data
            : [];
        if (fallbackRes.ok && fallbackList.length > 0) {
          const normalized = fallbackList
            .filter((it: any) => isFinishGoodItem(it))
            .map((it: any) => ({
              ...it,
              selling_price: Number(it.selling_price || it.unit_price || 0),
              available_qty: Number(
                it.free_stock ?? it.available_qty ?? it.stock_quantity ?? 0,
              ),
              free_stock: Number(
                it.free_stock ?? it.available_qty ?? it.stock_quantity ?? 0,
              ),
            }));
          setCatalogItems(normalized);
        } else if (res.ok) {
          setCatalogItems(primaryList);
        }
      } catch (e) {
        console.error("Failed to load finished goods catalog", e);
      } finally {
        if (!silent) setIsRefreshingCatalog(false);
      }
    },
    [user?.username],
  );

  // Auto-refresh Finished Goods catalog when user returns from Warehouse tab
  useEffect(() => {
    if (!isOpen) return;

    const handleFocus = () => {
      if (document.visibilityState === "visible") {
        fetchWarehouseCatalog(true);
      }
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);

    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [isOpen, fetchWarehouseCatalog]);

  // Auto-enrich existing/revising rows when Finished Goods catalog loads or updates
  useEffect(() => {
    if (!isOpen || fgCatalogItems.length === 0) return;
    setItems((prev) => {
      let changed = false;
      const enriched = prev.map((row) => {
        if (!row.item_code.trim() && !row.item_id) return row;
        const cleanCode = row.item_code.trim().toUpperCase();
        const match = fgCatalogItems.find(
          (c) =>
            (row.item_id && c.id === row.item_id) ||
            (c.item_code && c.item_code.trim().toUpperCase() === cleanCode),
        );
        if (!match) return row;

        const refPrice = Number(
          match.selling_price || match.unit_price || match.price || 0,
        );
        const availQty = Number(match.available_qty ?? match.free_stock ?? 0);
        const nextDim = match.dimension || "";
        const nextSpec = match.spec || "";

        if (
          row.item_id !== match.id ||
          row.title !== match.name ||
          row.ref_price !== refPrice ||
          row.available_qty !== availQty ||
          row.dimension !== nextDim ||
          row.spec !== nextSpec
        ) {
          changed = true;
          return {
            ...row,
            item_id: match.id,
            item_code: match.item_code || row.item_code,
            title: match.name,
            dimension: nextDim,
            spec: nextSpec,
            uom: match.uom || row.uom || "Unit",
            ref_price: refPrice,
            available_qty: availQty,
            price: row.price || (refPrice > 0 ? String(refPrice) : ""),
            material_cost:
              match.material_cost !== undefined
                ? Number(match.material_cost)
                : row.material_cost,
          };
        }
        return row;
      });
      return changed ? enriched : prev;
    });
  }, [isOpen, fgCatalogItems]);

  // Load Customers & Finished Goods Catalog on Open
  useEffect(() => {
    if (isOpen) {
      const fetchCustomers = async () => {
        try {
          const res = await apiFetch("/api/sales/customers", {}, user?.username);
          if (res.ok && Array.isArray(res.data)) {
            setCustomers(res.data);
          }
        } catch (e) {
          console.error("Failed to load customers for quotation", e);
        }
      };

      fetchCustomers();
      fetchWarehouseCatalog();

      if (revisingData) {
        setCustomerId(revisingData.customer_id || "");
        setQuotationTitle(revisingData.title || "");
        setValidityDays((revisingData.validity_days || 20).toString());
        setRemarks(revisingData.remarks || "");

        // Payment Terms
        const pt = revisingData.payment_terms || "Net 30 Days";
        if ([
          "Cash Before Delivery (CBD)",
          "Cash On Delivery (COD)",
          "Net 7 Days",
          "Net 14 Days",
          "Net 30 Days",
          "Net 45 Days",
          "Net 60 Days",
          "50% Down Payment, 50% Upon Delivery",
          "30% Down Payment, 70% Upon Delivery",
        ].includes(pt)) {
          setPaymentTerms(pt);
          setCustomPaymentTerms("");
        } else {
          setPaymentTerms("CUSTOM");
          setCustomPaymentTerms(pt);
        }

        const tr = revisingData.tax_rate ?? 12;
        const pr = revisingData.pph_rate ?? 0;
        const scheme = revisingData.tax_scheme || (tr === 0 ? "NON_PKP" : "DPP_NILAI_LAIN");

        setTaxRate(tr.toString());
        setPphRate(pr.toString());
        setTaxScheme(scheme);

        if (tr === 0 && pr === 0) setTaxCategory("NON_PKP");
        else if (pr === 2) setTaxCategory("SERVICES_DPP_LAIN");
        else setTaxCategory("GOODS_DPP_LAIN");

        setDiscountRate((revisingData.discount_rate || 0).toString());

        if (revisingData.items && revisingData.items.length > 0) {
          setItems(
            revisingData.items.map((i: any) => ({
              item_code: i.item_code || i.sku || "",
              title: i.title || i.item_name || "",
              qty: String(i.qty || 1),
              uom: i.uom || "Unit",
              price: String(i.unit_price || ""),
              item_id: i.item_id || "",
              material_cost: i.material_cost,
            })),
          );
        } else {
          setItems([{ item_code: "", title: "", qty: "1", uom: "Unit", price: "", item_id: "" }]);
        }
      } else {
        // Reset form on open
        setCustomerId(initialCustomerId || "");
        setQuotationTitle("");
        setTaxCategory("GOODS_DPP_LAIN");
        setTaxRate("12");
        setPphRate("0");
        setTaxScheme("DPP_NILAI_LAIN");
        setValidityDays("20");
        setPaymentTerms("Net 30 Days");
        setCustomPaymentTerms("");
        setRemarks("");
        setDiscountRate("0");
        setItems([{ item_code: "", title: "", qty: "1", uom: "Unit", price: "", item_id: "" }]);
      }
    }
  }, [isOpen, user?.username, revisingData, initialCustomerId]);

  const handleTaxCategoryChange = (val: string) => {
    setTaxCategory(val);
    if (val === "GOODS_DPP_LAIN") {
      setTaxRate("12");
      setPphRate("0");
      setTaxScheme("DPP_NILAI_LAIN");
    } else if (val === "SERVICES_DPP_LAIN") {
      setTaxRate("12");
      setPphRate("2");
      setTaxScheme("DPP_NILAI_LAIN");
    } else if (val === "NON_PKP") {
      setTaxRate("0");
      setPphRate("0");
      setTaxScheme("NON_PKP");
    }
  };

  // Handler for typing SKU / Item Code manually:
  // Auto-populates Product Description, Dimension, Spec, UOM & SSOT Price on exact SKU match (BOM/General Request mechanism)
  const handleItemCodeChange = useCallback(
    (idx: number, inputCode: string) => {
      const cleanInput = inputCode.trim().toUpperCase();
      const exactMatch = fgCatalogItems.find(
        (c) => c.item_code && c.item_code.trim().toUpperCase() === cleanInput,
      );

      setItems((prev) => {
        const updated = [...prev];
        if (!updated[idx]) return prev;

        if (exactMatch) {
          const refPrice = Number(
            exactMatch.selling_price ||
              exactMatch.unit_price ||
              exactMatch.price ||
              0,
          );
          updated[idx] = {
            ...updated[idx],
            item_code: exactMatch.item_code || inputCode,
            item_id: exactMatch.id,
            title: exactMatch.name,
            dimension: exactMatch.dimension || "",
            spec: exactMatch.spec || "",
            uom: exactMatch.uom || "Unit",
            price: refPrice > 0 ? String(refPrice) : updated[idx].price || "",
            ref_price: refPrice,
            available_qty: Number(
              exactMatch.available_qty ?? exactMatch.free_stock ?? 0,
            ),
            material_cost:
              exactMatch.material_cost !== undefined
                ? Number(exactMatch.material_cost)
                : Math.round((refPrice || 0) * 0.65),
          };
        } else {
          updated[idx] = {
            ...updated[idx],
            item_code: inputCode,
            item_id: "",
            title: "",
            dimension: "",
            spec: "",
            uom: "Unit",
            ref_price: undefined,
            available_qty: undefined,
          };
        }

        return updated;
      });
    },
    [fgCatalogItems],
  );

  // Handler for selecting an item from either the floating suggest dropdown or the full Registry Search Modal
  const handleSelectCatalogItem = useCallback(
    (idx: number, catItem: QuotationCatalogItem) => {
      const refPrice = Number(
        catItem.selling_price || catItem.unit_price || catItem.price || 0,
      );
      setItems((prev) => {
        const updated = [...prev];
        if (!updated[idx]) return prev;
        updated[idx] = {
          ...updated[idx],
          item_id: catItem.id,
          item_code: catItem.item_code || "",
          title: catItem.name,
          dimension: catItem.dimension || "",
          spec: catItem.spec || "",
          uom: catItem.uom || "Unit",
          price: refPrice > 0 ? String(refPrice) : updated[idx].price || "",
          ref_price: refPrice,
          available_qty: Number(
            catItem.available_qty ?? catItem.free_stock ?? 0,
          ),
          material_cost:
            catItem.material_cost !== undefined
              ? Number(catItem.material_cost)
              : Math.round((refPrice || 0) * 0.65),
        };
        return updated;
      });
    },
    [],
  );

  const handleOpenSearchModal = useCallback(
    (idx: number, initialQuery = "") => {
      setSearchTerm(initialQuery);
      setSearchModal({ isOpen: true, rowIndex: idx });
    },
    [],
  );

  const linkedItemsCount = useMemo(
    () => items.filter((i) => Boolean(i.item_id && i.title.trim())).length,
    [items],
  );

  const finalPaymentTerms =
    paymentTerms === "CUSTOM" ? customPaymentTerms.trim() || "Custom Terms" : paymentTerms;

  // B2B Quotation Submission
  const submitAs = async (status: string) => {
    if (!customerId) {
      showToast("Please select a registered corporate client first", "error");
      return;
    }
    if (!quotationTitle.trim()) {
      showToast("Quotation project title is required", "error");
      return;
    }

    // Strict validation: every line item must be a registered Finished Good in warehouse
    const validItems = items.filter((i) => i.item_code.trim() !== "" || i.title.trim() !== "");

    if (validItems.length === 0) {
      showToast("Please add at least one registered Finished Good item", "error");
      return;
    }

    const unselectedItem = validItems.some((i) => !i.item_id || !i.title.trim());
    if (unselectedItem) {
      showToast(
        "All quotation items must be selected from the registered Finish Goods master in warehouse inventory.",
        "error"
      );
      return;
    }

    // Strict validation: Reject Machine items and all non-Finish Goods items
    const invalidNonFgItem = validItems.find((i) => {
      const code = (i.item_code || "").trim().toUpperCase();
      const cat = catalogItems.find((c) => c.id === i.item_id || c.item_code?.toUpperCase() === code);
      if (cat && !isFinishGoodItem(cat)) return true;
      if (code.startsWith("MC - ") || code.startsWith("MC-")) return true;
      return false;
    });

    if (invalidNonFgItem) {
      showToast(
        `Item [${invalidNonFgItem.item_code || invalidNonFgItem.title}] cannot be included in Quotations. Quotations are exclusively reserved for Finish Goods (FG - ...). Machine items and other materials are not permitted.`,
        "error"
      );
      return;
    }

    // Strict validation: Unit price must be entered and > 0 for all items
    const hasInvalidPrice = validItems.some(
      (i) => !i.price || isNaN(parseFloat(i.price)) || parseFloat(i.price) <= 0
    );
    if (hasInvalidPrice) {
      showToast("Please enter a valid unit price for all quotation items.", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        customer_id: customerId,
        sales_channel: "B2B_PROJECT",
        settlement_type: "CREDIT_TERM",
        status, // 'DRAFT' or 'PENDING'
        title: quotationTitle.trim(),
        amount: breakdown.grandTotal,
        dpp: breakdown.dpp,
        dpp_nilai_lain: breakdown.dppNilaiLain,
        rounding_factor: breakdown.roundingFactor,
        grand_total: breakdown.grandTotal,
        validity_days: parseInt(validityDays) || 20,
        payment_terms: finalPaymentTerms,
        payment_method: finalPaymentTerms,
        remarks,
        tax_rate: parseFloat(taxRate) || 0,
        pph_rate: parseFloat(pphRate) || 0,
        tax_scheme: taxScheme,
        discount_rate: parseFloat(discountRate) || 0,
        items: validItems.map((i) => ({
          item_code: i.item_code || null,
          title: i.title.trim(),
          qty: Number(i.qty) || 1,
          uom: i.uom || "Unit",
          unit_price: Number(i.price) || 0,
          item_id: i.item_id || null,
          material_cost: i.material_cost || null,
        })),
      };

      const endpoint = revisingData
        ? `/api/quotations/${revisingData.id}`
        : "/api/quotations";
      const method = revisingData ? "PUT" : "POST";

      const res = await apiFetch(
        endpoint,
        {
          method,
          body: JSON.stringify(payload),
        },
        user?.username,
      );

      if (res.ok) {
        showToast(
          revisingData
            ? "Quotation updated and resubmitted successfully"
            : "Commercial Quotation created successfully",
          "success",
        );
        onSuccess(res.data?.data || payload);
        onClose();
      } else {
        showToast(
          res.error ||
            `Failed to ${revisingData ? "update" : "create"} quotation`,
          "error",
        );
      }
    } catch (err: any) {
      console.error(err);
      showToast(
        `Error: ` + (err.message || "Unknown error"),
        "error",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="6xl"
      title={
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-stone-100 dark:bg-stone-800 text-stone-900 dark:text-white rounded-2xl">
            <FileText className="w-5 h-5 text-stone-800 dark:text-stone-200" />
          </div>
          <div>
            <h3 className="text-stone-900 dark:text-white font-bold text-lg uppercase tracking-tight">
              {revisingData
                ? `Revise Quotation: ${revisingData.quotation_number}`
                : "Create Commercial Quotation"}
            </h3>
            <p className="text-[10px] text-stone-500 font-semibold uppercase tracking-widest mt-0.5">
              Official commercial quotation with warehouse inventory linkage and payment terms
            </p>
          </div>
        </div>
      }
      contentClassName="p-0 flex flex-col min-h-0"
      footer={
        <div className="flex flex-wrap justify-between items-center gap-3 w-full">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              variant="secondary"
            >
              Cancel
            </Button>
            <div className="hidden sm:flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
              <span>
                {linkedItemsCount}/{items.length} FG linked
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-bold text-stone-900 dark:text-stone-100">
                {formatIDR(netEarnings)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 ml-auto">
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              onClick={() => submitAs("DRAFT")}
            >
              {isSubmitting ? "Saving..." : "Save Draft"}
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={isSubmitting}
              onClick={() => submitAs("PENDING")}
              className="font-bold shadow-xs"
            >
              {isSubmitting ? "Submitting..." : "Submit Official Quotation"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="p-5 sm:p-6 space-y-6">
        {revisingData && revisingData.revision_note && (
          <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 rounded-xl p-4 flex items-start gap-3 shadow-2xs">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-bold text-rose-800 dark:text-rose-200 uppercase tracking-wider mb-1">
                Management Revision Note
              </div>
              <div className="text-sm font-medium text-rose-700 dark:text-rose-300 leading-relaxed">
                &ldquo;{revisingData.revision_note}&rdquo;
              </div>
            </div>
          </div>
        )}

        {/* Corporate Client & Project Details */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
          {/* B2B Corporate Profile Selection */}
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-[10px] font-bold text-stone-500 dark:text-stone-400 uppercase tracking-widest ml-1">
              Registered Corporate Client *
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none z-10">
                <Landmark className="w-4 h-4" />
              </div>
              <select
                required
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full pl-11 pr-10 py-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs font-bold text-stone-900 dark:text-white focus:border-stone-900 dark:focus:border-stone-400 outline-none cursor-pointer appearance-none"
              >
                <option value="">-- Select Corporate Client --</option>
                {customers
                  .filter((c) => c.id !== "CUS-WALKIN")
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.code ? `(${c.code})` : ""}
                    </option>
                  ))}
              </select>
            </div>
            {selectedCustomer && (
              <div className="flex items-center gap-2 mt-1 px-1 text-[11px]">
                {selectedCustomer.npwp ? (
                  <span className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Tax ID: {selectedCustomer.npwp}
                  </span>
                ) : (
                  <span className="text-[11px] text-stone-400 dark:text-stone-500 italic">
                    No registered Tax ID
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Project Title */}
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest ml-1">
              Project Subject / Quotation Title *
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none z-10">
                <FileText className="w-4 h-4" />
              </div>
              <input
                required
                type="text"
                value={quotationTitle}
                onChange={(e) => setQuotationTitle(e.target.value)}
                placeholder="e.g. Supply of Concrete Paving Blocks K-300 for Grand Harmoni Project"
                className="w-full pl-11 pr-4 py-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs font-bold text-stone-900 dark:text-white focus:border-stone-900 outline-none"
              />
            </div>
          </div>

          {/* Payment Terms */}
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest ml-1 flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5 text-stone-500" />
              Payment Terms & Schedule *
            </label>
            <div className="space-y-2">
              <select
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className="w-full px-4 py-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs font-bold text-stone-900 dark:text-white outline-none cursor-pointer"
              >
                <option value="Net 30 Days">Net 30 Days (Standard B2B Terms)</option>
                <option value="Net 14 Days">Net 14 Days</option>
                <option value="Net 7 Days">Net 7 Days</option>
                <option value="Net 45 Days">Net 45 Days</option>
                <option value="Net 60 Days">Net 60 Days</option>
                <option value="Cash Before Delivery (CBD)">Cash Before Delivery (CBD)</option>
                <option value="Cash On Delivery (COD)">Cash On Delivery (COD)</option>
                <option value="50% Down Payment, 50% Upon Delivery">50% Down Payment, 50% Upon Delivery</option>
                <option value="30% Down Payment, 70% Upon Delivery">30% Down Payment, 70% Upon Delivery</option>
                <option value="CUSTOM">Other Custom Terms...</option>
              </select>
              {paymentTerms === "CUSTOM" && (
                <input
                  type="text"
                  required
                  value={customPaymentTerms}
                  onChange={(e) => setCustomPaymentTerms(e.target.value)}
                  placeholder="e.g. 25% DP, 50% Milestone 1, 25% Completion"
                  className="w-full px-4 py-2 bg-stone-50 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 rounded-xl text-xs font-bold text-stone-900 dark:text-white outline-none"
                />
              )}
            </div>
          </div>

          {/* Validity Period */}
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest ml-1">
              Quotation Validity Period
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none z-10">
                <Calendar className="w-4 h-4" />
              </div>
              <input
                required
                type="number"
                min="1"
                value={validityDays}
                onChange={(e) => setValidityDays(e.target.value)}
                className="w-full pl-11 pr-28 py-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs font-bold font-mono text-stone-900 dark:text-white outline-none"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-stone-400">
                Business Days
              </span>
            </div>
          </div>
        </div>

        {/* Finished Goods Line Items with Portal Suggest Droplist & Registry Search (BOM/General Request UX) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-xs font-bold text-stone-900 dark:text-stone-100 flex items-center gap-2">
                <Package className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Finished Goods &amp; Deliverables ({items.length})</span>
              </h4>
              <span className="text-xs text-stone-400 dark:text-stone-500 hidden sm:inline">
                ·
              </span>
              <span className="text-[11px] font-medium text-stone-500 dark:text-stone-400 hidden sm:inline font-mono tabular-nums">
                {fgCatalogItems.length} registered FG SKUs available
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fetchWarehouseCatalog()}
                disabled={isRefreshingCatalog}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 px-2.5 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 transition-colors cursor-pointer"
                title="Refresh Finished Goods from Warehouse Catalog"
              >
                <RefreshCw
                  className={cn(
                    "w-3.5 h-3.5",
                    isRefreshingCatalog && "animate-spin text-emerald-600",
                  )}
                />
                <span className="hidden sm:inline">Refresh Catalog</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    {
                      item_code: "",
                      title: "",
                      qty: "1",
                      uom: "Unit",
                      price: "",
                      item_id: "",
                    },
                  ])
                }
                className="flex items-center gap-1.5 text-xs font-bold text-stone-700 dark:text-stone-200 hover:text-stone-950 dark:hover:text-white bg-stone-100 dark:bg-stone-800 hover:bg-stone-200 dark:hover:bg-stone-700 px-3.5 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            </div>
          </div>

          <div className="border border-stone-200 dark:border-stone-800 rounded-2xl bg-white dark:bg-stone-900 shadow-2xs overflow-x-auto">
            <div className="min-w-[820px]">
              {/* Table Headers */}
              <div className="flex gap-2.5 bg-stone-50 dark:bg-stone-800/80 border-b border-stone-200 dark:border-stone-800 px-4 py-3 text-[10px] font-bold text-stone-500 dark:text-stone-400 uppercase tracking-wider select-none rounded-t-2xl">
                <div className="w-[200px]">Item Code (FG SKU) *</div>
                <div className="flex-1">Product Description &amp; Spec</div>
                <div className="w-[80px] text-center">Qty</div>
                <div className="w-[80px] text-center">UOM</div>
                <div className="w-[155px] text-right">Unit Price *</div>
                <div className="w-[130px] text-right pr-2">Subtotal</div>
                <div className="w-8"></div>
              </div>

              {/* List Row Elements */}
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {items.map((item, idx) => {
                  const isUnregistered =
                    Boolean(item.item_code.trim()) && !item.item_id;
                  const priceDiffersFromRef =
                    typeof item.ref_price === "number" &&
                    item.ref_price > 0 &&
                    Number(item.price || 0) !== item.ref_price;

                  return (
                    <div
                      key={idx}
                      className="px-4 py-2.5 hover:bg-stone-50/50 dark:hover:bg-stone-800/30 transition-colors space-y-2"
                    >
                      <div className="flex gap-2.5 items-start">
                        {/* Portal-Mounted Item Code Autocomplete + Registry Search Trigger */}
                        <div className="w-[200px] shrink-0">
                          <QuotationItemAutocomplete
                            value={item.item_code}
                            selectedItemId={item.item_id}
                            catalogItems={fgCatalogItems}
                            alreadySelectedIds={alreadySelectedIds}
                            isLoadingCatalog={isRefreshingCatalog}
                            onChangeCode={(val) =>
                              handleItemCodeChange(idx, val)
                            }
                            onSelectItem={(cat) =>
                              handleSelectCatalogItem(idx, cat)
                            }
                            onOpenSearchModal={() =>
                              handleOpenSearchModal(idx, item.item_code)
                            }
                          />
                        </div>

                        {/* Product Description (Auto-populated from FG SSOT, clickable when empty to open catalog) */}
                        <div className="flex-1 min-w-0">
                          <input
                            type="text"
                            readOnly
                            tabIndex={-1}
                            value={item.title}
                            onClick={() => {
                              if (!item.item_id) {
                                handleOpenSearchModal(idx, item.item_code);
                              }
                            }}
                            placeholder={
                              isUnregistered
                                ? "Click to browse valid Finished Good from catalog"
                                : "Auto-populated from Item Code (or click to browse)"
                            }
                            className={cn(
                              "w-full px-3 py-2 rounded-xl text-xs font-semibold outline-none transition-all",
                              item.item_id
                                ? "bg-stone-50/80 dark:bg-stone-800/60 border border-stone-200/80 dark:border-stone-700 text-stone-900 dark:text-stone-100 font-bold cursor-not-allowed select-none"
                                : "bg-stone-50/40 dark:bg-stone-800/20 border border-dashed border-stone-200 dark:border-stone-700 text-stone-500 dark:text-stone-400 placeholder:text-stone-400 dark:placeholder:text-stone-500 cursor-pointer hover:border-stone-400 dark:hover:border-stone-500",
                            )}
                          />
                          {item.item_id && (
                            <div className="mt-1 px-1 flex items-center gap-1.5 text-[10.5px] font-mono tabular-nums text-stone-500 dark:text-stone-400 truncate">
                              {item.dimension && (
                                <>
                                  <span>{item.dimension}</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              {item.spec && (
                                <>
                                  <span className="truncate">{item.spec}</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span>
                                Stock:{" "}
                                <strong
                                  className={
                                    Number(item.available_qty || 0) > 0
                                      ? "text-emerald-700 dark:text-emerald-400"
                                      : "text-stone-400 dark:text-stone-500"
                                  }
                                >
                                  {Number(item.available_qty || 0).toLocaleString(
                                    "en-US",
                                  )}
                                </strong>
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Quantity */}
                        <div className="w-[80px] shrink-0">
                          <input
                            required
                            type="number"
                            min="0.1"
                            step="any"
                            value={item.qty}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, qty: nextVal } : it,
                                ),
                              );
                            }}
                            placeholder="Qty"
                            className="w-full px-2 py-2 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs font-bold font-mono tabular-nums text-stone-900 dark:text-white text-center outline-none focus:border-stone-900 dark:focus:border-stone-400"
                          />
                        </div>

                        {/* UOM Display (Auto-populated from Finished Good) */}
                        <div className="w-[80px] shrink-0">
                          <input
                            type="text"
                            readOnly
                            tabIndex={-1}
                            value={item.uom || "Unit"}
                            className="w-full px-2 py-2 bg-stone-50/80 dark:bg-stone-800/60 border border-stone-200/80 dark:border-stone-700 rounded-xl text-xs font-semibold text-stone-600 dark:text-stone-300 text-center cursor-not-allowed outline-none select-none"
                          />
                        </div>

                        {/* Unit Price (Quotation Commercial Negotiation Value) */}
                        <div className="w-[155px] shrink-0">
                          <div className="relative">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold font-mono text-stone-400 select-none">
                              Rp
                            </span>
                            <input
                              required
                              type="text"
                              value={
                                item.price
                                  ? formatNumberWithDots(item.price)
                                  : ""
                              }
                              onChange={(e) => {
                                const val = e.target.value.replace(/[^\d]/g, "");
                                setItems((prev) =>
                                  prev.map((it, i) =>
                                    i === idx ? { ...it, price: val } : it,
                                  ),
                                );
                              }}
                              placeholder="0"
                              className="w-full pl-7 pr-2.5 py-2 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-xl text-xs font-bold font-mono tabular-nums text-stone-900 dark:text-white text-right outline-none focus:border-stone-900 dark:focus:border-stone-400 placeholder:text-stone-400"
                            />
                          </div>
                          {typeof item.ref_price === "number" &&
                            item.ref_price > 0 && (
                              <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] font-mono tabular-nums text-stone-400 dark:text-stone-500">
                                <span
                                  className="truncate"
                                  title="Reference selling price from Shop Management (SSOT)"
                                >
                                  SSOT: {formatIDR(item.ref_price)}
                                </span>
                                {priceDiffersFromRef && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setItems((prev) =>
                                        prev.map((it, i) =>
                                          i === idx
                                            ? {
                                                ...it,
                                                price: String(item.ref_price),
                                              }
                                            : it,
                                        ),
                                      )
                                    }
                                    className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                                    title="Reset price to SSOT reference"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                  </button>
                                )}
                              </div>
                            )}
                        </div>

                        {/* Cumulative Subtotal */}
                        <div className="w-[130px] shrink-0 text-right pr-2 pt-2 text-xs font-mono tabular-nums font-bold text-stone-900 dark:text-stone-100 tracking-tight">
                          {formatIDR(
                            (Number(item.qty) || 0) * (Number(item.price) || 0),
                          )}
                        </div>

                        {/* Action Delete */}
                        <div className="w-8 shrink-0 flex justify-center pt-1">
                          <Button
                            type="button"
                            variant="danger_soft"
                            size="icon-xs"
                            onClick={() =>
                              setItems((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            disabled={items.length === 1}
                            title="Remove Item"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                          </Button>
                        </div>
                      </div>

                      {/* Unregistered SKU Inline Warning Bar (matching BOM & General Request UX) */}
                      {isUnregistered && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/80">
                          <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>
                              SKU &ldquo;{item.item_code.trim()}&rdquo; is not
                              linked to a registered Finished Good. Select from
                              the dropdown or search catalog.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenSearchModal(idx, item.item_code)
                            }
                            className="h-7 px-2.5 rounded-lg bg-white dark:bg-stone-900 hover:bg-stone-50 dark:hover:bg-stone-800 border border-stone-200 dark:border-stone-700 text-[10.5px] font-bold text-stone-700 dark:text-stone-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
                          >
                            <Search className="w-3 h-3" />
                            <span>Search Catalog</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Financial Breakdown & Remarks */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
          {/* Remarks & Operations Notes */}
          <div className="space-y-1.5 flex flex-col h-full">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest ml-1">
              Operational & Delivery Notes
            </label>
            <textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Delivery Franco to project site / Including quality inspection certification..."
              className="w-full flex-1 min-h-[140px] px-4 py-3 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-2xl text-xs font-medium text-stone-850 dark:text-stone-200 outline-none resize-none"
            />
          </div>

          {/* Pricing Engine & Tax Calculation */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold text-stone-500 uppercase tracking-widest ml-1">
              Pricing & Tax Calculation
            </label>
            <div className="bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-4 space-y-3 shadow-xs">
              {/* Tax scheme selection */}
              <div className="bg-white dark:bg-stone-800/80 p-3 rounded-xl border border-stone-200 dark:border-stone-700 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[9px] font-black text-stone-600 dark:text-stone-300 uppercase tracking-wider">
                    Transaction Tax Scheme
                  </label>
                </div>
                <select
                  value={taxCategory}
                  onChange={(e) => handleTaxCategoryChange(e.target.value)}
                  className="w-full bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-stone-800 dark:text-stone-200 outline-none cursor-pointer"
                >
                  <option value="GOODS_DPP_LAIN">Goods: VAT 12% (Deemed Tax Base 11/12 PMK RI)</option>
                  <option value="SERVICES_DPP_LAIN">Services: VAT 12% (Deemed Tax Base) + WHT 23 (2%)</option>
                  <option value="NON_PKP">Non-PKP / Tax Exempt (VAT 0%, Income Tax 0%)</option>
                </select>
              </div>

              {/* Subtotal Gross */}
              <div className="flex justify-between items-center text-xs border-b border-stone-200/60 dark:border-stone-800 pb-2">
                <span className="font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wider text-[9px]">
                  Subtotal Gross
                </span>
                <span className="font-bold font-mono text-stone-700 dark:text-stone-300">
                  {formatIDRWithDecimals(subtotalAmount, 2)}
                </span>
              </div>

              {/* Discount */}
              <div className="flex justify-between items-center text-xs border-b border-stone-200/60 dark:border-stone-800 pb-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wider text-[9px]">
                    Discount
                  </span>
                  <div className="flex items-center h-7 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 shadow-2xs hover:border-stone-300 dark:hover:border-stone-600 focus-within:border-stone-800 dark:focus-within:border-stone-400 focus-within:ring-1 focus-within:ring-stone-800 dark:focus-within:ring-stone-400 transition-all overflow-hidden">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="any"
                      placeholder="0"
                      value={discountRate}
                      onChange={(e) => setDiscountRate(e.target.value)}
                      className="no-base-style !w-11 !h-full !bg-transparent !border-0 !border-none !rounded-none !shadow-none !min-h-0 !p-0 !pl-2.5 !pr-0.5 text-right text-xs font-bold font-mono text-stone-900 dark:text-white !outline-none focus:!ring-0 focus:!border-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <span className="text-[11px] font-bold text-stone-400 dark:text-stone-500 select-none pl-0.5 pr-2">
                      %
                    </span>
                    <div className="flex flex-col h-full border-l border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800/60 w-5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const curr = parseFloat(discountRate) || 0;
                          setDiscountRate(String(Math.min(100, Math.round((curr + 1) * 10) / 10)));
                        }}
                        className="flex-1 flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-200/60 dark:hover:bg-stone-700 transition-colors"
                        title="Add 1%"
                      >
                        <ChevronUp className="w-2.5 h-2.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const curr = parseFloat(discountRate) || 0;
                          setDiscountRate(String(Math.max(0, Math.round((curr - 1) * 10) / 10)));
                        }}
                        className="flex-1 flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-200/60 dark:hover:bg-stone-700 border-t border-stone-200 dark:border-stone-700 transition-colors"
                        title="Subtract 1%"
                      >
                        <ChevronDown className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                </div>
                <span className={cn("font-bold font-mono", parseFloat(discountRate) > 0 ? "text-rose-600" : "text-stone-400")}>
                  {parseFloat(discountRate) > 0 ? `- ${formatIDRWithDecimals(discountAmount, 2)}` : formatIDRWithDecimals(0, 2)}
                </span>
              </div>

              {/* Taxable Base */}
              <div className="flex justify-between items-center text-xs border-b border-stone-200/60 dark:border-stone-800 pb-2">
                <span className="font-bold text-stone-800 dark:text-stone-200 uppercase tracking-wider text-[9px]">
                  Taxable Base
                </span>
                <span className="font-black font-mono text-stone-900 dark:text-white">
                  {formatIDRWithDecimals(breakdown.dpp, 2)}
                </span>
              </div>

              {/* Deemed Tax Base (11/12) */}
              {breakdown.isDppNilaiLain && (
                <div className="flex justify-between items-center text-xs border-b border-stone-200/60 dark:border-stone-800 pb-1.5 bg-stone-100/60 dark:bg-stone-800/40 px-2 py-1 rounded">
                  <span className="font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wider text-[8.5px]">
                    Deemed Tax Base (11/12)
                  </span>
                  <span className="font-bold font-mono text-stone-800 dark:text-stone-200 text-[11px]">
                    {formatIDRWithDecimals(breakdown.dppNilaiLain, 2)}
                  </span>
                </div>
              )}

              {/* VAT */}
              {taxRate !== "0" && (
                <div className="flex justify-between items-center text-xs border-b border-stone-200/60 dark:border-stone-800 pb-2">
                  <span className="font-semibold text-stone-600 dark:text-stone-400 uppercase tracking-wider text-[9px]">
                    VAT {taxRate}% {breakdown.isDppNilaiLain ? "(Deemed 11/12)" : ""}
                  </span>
                  <span className="font-bold font-mono text-stone-800 dark:text-stone-200">
                    + {formatIDRWithDecimals(ppnTaxAmount, 2)}
                  </span>
                </div>
              )}

              {/* Grand Total */}
              <div className="flex justify-between items-center pt-1 border-t border-stone-300 dark:border-stone-700">
                <span className="font-black text-stone-950 dark:text-white uppercase tracking-widest text-[10px]">
                  GRAND TOTAL
                </span>
                <span className="text-base font-black font-mono text-stone-900 dark:text-white tracking-tight">
                  {formatIDRWithDecimals(netEarnings, 2)}
                </span>
              </div>

              {/* If Withholding Tax applies */}
              {breakdown.pphRate > 0 && (
                <div className="p-2.5 bg-amber-50/70 dark:bg-stone-800/60 border border-amber-200/80 dark:border-stone-700 rounded-xl space-y-1 mt-2">
                  <div className="flex justify-between text-xs text-stone-600 dark:text-stone-400">
                    <span>Withholding Tax ({breakdown.pphRate}%):</span>
                    <span className="font-mono font-bold text-rose-600">
                      - {formatIDRWithDecimals(breakdown.pphAmount, 2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs font-black text-emerald-800 dark:text-emerald-400 pt-1 border-t border-amber-200/60 dark:border-stone-700">
                    <span>Estimated Net Receivable:</span>
                    <span className="font-mono text-sm">{formatIDRWithDecimals(breakdown.netPayable, 2)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

      </div>

      {/* Full Finished Goods Registry Search Modal (matching BOM & General Request UX) */}
      <BomRegistrySearchModal
        isOpen={searchModal.isOpen}
        onClose={() => {
          setSearchModal({ isOpen: false, rowIndex: null });
          setSearchTerm("");
        }}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        isSearching={isRefreshingCatalog && fgCatalogItems.length === 0}
        searchResults={modalSearchResults}
        minQueryLength={1}
        selectItemFromSearch={(chosen) => {
          if (searchModal.rowIndex !== null) {
            handleSelectCatalogItem(searchModal.rowIndex, chosen);
          }
          setSearchModal({ isOpen: false, rowIndex: null });
          setSearchTerm("");
        }}
        title="Finished Goods Registry Search (SSOT)"
      />
    </Modal>
  );
};
