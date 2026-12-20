import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Plus, Trash2, Search, AlertTriangle, ShieldCheck, PackagePlus } from "lucide-react";
import {
  Modal,
  Button,
  Input,
  Select,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/shared/ui";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { formatIDR } from "@/utils/format";

interface ActiveProjectOption {
  project_id: string;
  project_name: string;
  spk_number?: string | null;
  bom_status?: string | null;
  bop_status?: string | null;
}

interface CatalogItem {
  id: string;
  item_code: string;
  name: string;
  dimension?: string;
  spec?: string;
  uom?: string;
  unit_price?: number;
  category?: string;
  type?: string;
  free_stock?: number;
  physical_qty?: number;
}

interface DraftLine {
  uid: string;
  item_id: string;
  item_code: string;
  item_name: string;
  dimension: string;
  spec: string;
  uom: string;
  qty: string;
  unit_price: string;
  free_stock: number;
}

interface SupplementaryProjectPrModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialProjectId?: string | null;
}

const REASON_OPTIONS = [
  { value: "SCRAP_REPLACEMENT", label: "Scrap Replacement" },
  { value: "ENGINEERING_REVISION", label: "Engineering Revision" },
  { value: "URGENT_SHORTAGE", label: "Urgent Shop-Floor Shortage" },
];

const URGENCY_OPTIONS = [
  { value: "HIGH", label: "High Priority" },
  { value: "CRITICAL", label: "Critical / Line Stop" },
  { value: "NORMAL", label: "Normal" },
];

export const SupplementaryProjectPrModal: React.FC<SupplementaryProjectPrModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialProjectId,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [projects, setProjects] = useState<ActiveProjectOption[]>([]);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [projectId, setProjectId] = useState("");
  const [reasonCategory, setReasonCategory] = useState("SCRAP_REPLACEMENT");
  const [urgency, setUrgency] = useState("HIGH");
  const [expectedDate, setExpectedDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return d.toISOString().split("T")[0];
  });
  const [remarks, setRemarks] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [itemSearch, setItemSearch] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadMetadata = useCallback(async () => {
    setIsLoadingMeta(true);
    setMetaError(null);
    try {
      const [candRes, invRes] = await Promise.all([
        apiFetch("/api/purchasing/procurement-plans/candidates", {}, user?.username),
        apiFetch("/api/inventory", {}, user?.username),
      ]);

      if (!candRes.ok) {
        throw new Error(candRes.error || "Failed to load active projects");
      }
      const list = Array.isArray(candRes.data?.pr_candidates)
        ? candRes.data.pr_candidates
        : [];
      setProjects(list);
      setProjectId((prev) => {
        if (initialProjectId && list.some((p: any) => p.project_id === initialProjectId)) {
          return initialProjectId;
        }
        if (prev && list.some((p: any) => p.project_id === prev)) {
          return prev;
        }
        return list.length > 0 ? list[0].project_id : "";
      });

      if (invRes.ok) {
        const rawItems = Array.isArray(invRes.data)
          ? invRes.data
          : Array.isArray(invRes.data?.items)
            ? invRes.data.items
            : [];
        const nonFg = rawItems
          .map((it: any) => ({
            id: String(it.item_id || it.id || ""),
            item_code: String(it.item_code || it.code || ""),
            name: String(it.item_name || it.name || ""),
            dimension: String(it.dimension || ""),
            spec: String(it.spec || ""),
            uom: String(it.uom || "PCS"),
            unit_price: Number(it.unit_price || 0),
            category: String(it.category || it.type || ""),
            type: String(it.type || ""),
            free_stock: Number(it.free_stock ?? it.available_qty ?? 0),
            physical_qty: Number(it.physical_qty ?? 0),
          }))
          .filter((it: CatalogItem) => {
            if (!it.id) return false;
            const cat = it.category?.toUpperCase() || "";
            const code = it.item_code.toUpperCase();
            return (
              cat !== "FINISHED" &&
              cat !== "FINISH_GOOD" &&
              cat !== "FG" &&
              !code.startsWith("FG-")
            );
          });
        setCatalogItems(nonFg);
      }
    } catch (err: any) {
      setMetaError(err?.message || "Failed to load project & material catalog");
    } finally {
      setIsLoadingMeta(false);
    }
  }, [initialProjectId, user?.username]);

  useEffect(() => {
    if (isOpen) {
      setSubmitError(null);
      loadMetadata();
    }
  }, [isOpen, loadMetadata]);

  const matchingItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return catalogItems.slice(0, 12);
    return catalogItems
      .filter(
        (it) =>
          it.item_code.toLowerCase().includes(q) ||
          it.name.toLowerCase().includes(q) ||
          (it.spec || "").toLowerCase().includes(q) ||
          (it.dimension || "").toLowerCase().includes(q),
      )
      .slice(0, 14);
  }, [catalogItems, itemSearch]);

  const handleAddItem = (item: CatalogItem) => {
    setLines((prev) => {
      const exists = prev.find((l) => l.item_id === item.id);
      if (exists) {
        return prev.map((l) =>
          l.item_id === item.id
            ? { ...l, qty: String((Number(l.qty) || 0) + 1) }
            : l,
        );
      }
      return [
        ...prev,
        {
          uid: `${item.id}-${Date.now()}`,
          item_id: item.id,
          item_code: item.item_code,
          item_name: item.name,
          dimension: item.dimension || "",
          spec: item.spec || "",
          uom: item.uom || "PCS",
          qty: "1",
          unit_price: String(item.unit_price || 0),
          free_stock: Number(item.free_stock || 0),
        },
      ];
    });
    setItemSearch("");
    setShowDropdown(false);
    setSubmitError(null);
  };

  const handleUpdateLine = (uid: string, field: keyof DraftLine, value: string) => {
    setLines((prev) =>
      prev.map((l) => (l.uid === uid ? { ...l, [field]: value } : l)),
    );
  };

  const handleRemoveLine = (uid: string) => {
    setLines((prev) => prev.filter((l) => l.uid !== uid));
  };

  const totalEstimated = useMemo(
    () =>
      lines.reduce(
        (sum, l) => sum + Math.max(0, Number(l.qty) || 0) * Math.max(0, Number(l.unit_price) || 0),
        0,
      ),
    [lines],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!projectId) {
      setSubmitError("Select an active project first.");
      return;
    }
    const validLines = lines.filter((l) => Number(l.qty) > 0);
    if (validLines.length === 0) {
      setSubmitError("Add at least one material line with quantity greater than 0.");
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const res = await apiFetch(
        "/api/purchasing/supplementary-pr",
        {
          method: "POST",
          body: JSON.stringify({
            project_id: projectId,
            reason_category: reasonCategory,
            urgency,
            expected_delivery_date: expectedDate,
            remarks,
            items: validLines.map((l) => ({
              item_id: l.item_id,
              item_code: l.item_code,
              item_name: l.item_name,
              dimension: l.dimension,
              spec: l.spec,
              uom: l.uom,
              qty: Number(l.qty),
              unit_price: Number(l.unit_price) || 0,
            })),
          }),
        },
        user?.username,
      );

      if (!res.ok) {
        setSubmitError(res.error || "Failed to create Supplementary Project PR.");
        return;
      }

      showToast(
        res.data?.message || `Supplementary PR ${res.data?.pr_number || ""} created.`,
        "success",
      );
      setLines([]);
      setRemarks("");
      onSuccess();
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || "Network error while creating PR.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="4xl"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-200">
            <PackagePlus className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Create Supplementary Project PR
            </div>
            <div className="text-[11px] text-stone-500 dark:text-stone-400 font-normal">
              Additional project materials outside baseline MRP waves · Manager PIN required
            </div>
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-between w-full gap-3">
          <div className="text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
            Total Est.:{" "}
            <span className="font-bold text-stone-900 dark:text-stone-100">
              {formatIDR(totalEstimated)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="supplementary-pr-form"
              variant="primary"
              size="sm"
              disabled={isSubmitting || lines.length === 0 || !projectId}
            >
              {isSubmitting ? "Saving..." : "Issue Supplementary PR"}
            </Button>
          </div>
        </div>
      }
    >
      <form id="supplementary-pr-form" onSubmit={handleSubmit} className="space-y-4">
        {metaError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{metaError}</span>
            </div>
            <Button type="button" size="xs" variant="secondary" onClick={loadMetadata}>
              Retry
            </Button>
          </div>
        )}

        {submitError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1">
              Active Project
            </label>
            <Select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              disabled={isLoadingMeta || projects.length === 0}
              options={
                projects.length === 0
                  ? [{ value: "", label: isLoadingMeta ? "Loading active projects..." : "No active projects" }]
                  : projects.map((p) => ({
                      value: p.project_id,
                      label: `${p.spk_number || p.project_id} — ${p.project_name}`,
                    }))
              }
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1">
              Reason Category
            </label>
            <Select
              value={reasonCategory}
              onChange={(e) => setReasonCategory(e.target.value)}
              options={REASON_OPTIONS}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1">
              Target Arrival Date
            </label>
            <Input
              type="date"
              value={expectedDate}
              onChange={(e) => setExpectedDate(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1">
              Priority
            </label>
            <Select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              options={URGENCY_OPTIONS}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1">
            Notes &amp; Reference (NDP / Scrap / Engineering Revision)
          </label>
          <Input
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="e.g., SS400 plate replacement for bending scrap lot #2..."
          />
        </div>

        {/* Item Autocomplete Picker */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-stone-700 dark:text-stone-300">
            Add Material from Master Catalog (Non-FG)
          </label>
          <div className="relative">
            <Input
              value={itemSearch}
              onChange={(e) => {
                setItemSearch(e.target.value);
                setShowDropdown(true);
              }}
              onFocus={() => setShowDropdown(true)}
              placeholder="Search SKU code, material name, dimension, or spec..."
              leftIcon={<Search className="w-3.5 h-3.5" />}
            />
            {showDropdown && (
              <div className="absolute z-30 mt-1 w-full max-h-60 overflow-y-auto rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-700 shadow-lg divide-y divide-stone-100 dark:divide-stone-800">
                {matchingItems.length === 0 ? (
                  <div className="p-3 text-xs text-stone-500 dark:text-stone-400 text-center">
                    Material not found in Master Item Catalog.
                  </div>
                ) : (
                  matchingItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => handleAddItem(it)}
                      className="w-full px-3 py-2 text-left hover:bg-stone-50 dark:hover:bg-stone-800/80 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                          <span className="font-mono text-stone-600 dark:text-stone-300 mr-1.5">
                            {it.item_code}
                          </span>
                          {it.name}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                          {[it.spec, it.dimension, it.uom].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                        <div className="text-stone-700 dark:text-stone-300 font-semibold">
                          Free: {Number(it.free_stock || 0).toLocaleString("en-US")} {it.uom}
                        </div>
                        <div className="text-stone-400 dark:text-stone-500">
                          {formatIDR(Number(it.unit_price || 0))}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>

        {/* Selected Lines Table */}
        <div className="rounded-xl border border-stone-200 dark:border-stone-800 overflow-hidden">
          <div className="px-3.5 py-2 bg-stone-50 dark:bg-stone-900/80 border-b border-stone-200 dark:border-stone-800 flex items-center justify-between text-xs font-semibold text-stone-700 dark:text-stone-300">
            <span>Requested Items ({lines.length})</span>
            {showDropdown && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setShowDropdown(false)}
              >
                Close suggestions
              </Button>
            )}
          </div>

          {lines.length === 0 ? (
            <div className="p-6 text-center text-xs text-stone-500 dark:text-stone-400">
              No materials selected. Search the catalog above to add items.
            </div>
          ) : (
            <Table unbordered compact className="min-w-[600px]">
              <TableHeader>
                <TableRow hoverable={false}>
                  <TableHead>Material</TableHead>
                  <TableHead className="text-right w-28">Free Stock</TableHead>
                  <TableHead className="text-right w-28">Order Qty</TableHead>
                  <TableHead className="text-right w-36">Est. Price</TableHead>
                  <TableHead className="text-right w-12">&nbsp;</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((line) => (
                  <TableRow key={line.uid}>
                    <TableCell>
                      <div className="font-mono font-semibold text-stone-900 dark:text-stone-100">
                        {line.item_code}
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-stone-400">
                        {line.item_name}
                        {(line.spec || line.dimension) && (
                          <span> · {[line.spec, line.dimension].filter(Boolean).join(" / ")}</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums text-stone-600 dark:text-stone-300">
                      {line.free_stock.toLocaleString("en-US")} {line.uom}
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        min="0.01"
                        step="any"
                        value={line.qty}
                        onChange={(e) => handleUpdateLine(line.uid, "qty", e.target.value)}
                        className="h-8 px-2 py-1 text-right rounded-lg"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        value={line.unit_price}
                        onChange={(e) => handleUpdateLine(line.uid, "unit_price", e.target.value)}
                        className="h-8 px-2 py-1 text-right rounded-lg"
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleRemoveLine(line.uid)}
                        className="text-stone-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        title="Remove line"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        <div className="p-3 rounded-xl bg-stone-50 dark:bg-stone-900/60 border border-stone-200/80 dark:border-stone-800 flex items-start gap-2.5 text-[11px] text-stone-600 dark:text-stone-400">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div>
            Issued as <span className="font-mono font-semibold">DRAFTED</span>; requires Manager PIN authorization in PR Registry before PO creation.
          </div>
        </div>
      </form>
    </Modal>
  );
};
