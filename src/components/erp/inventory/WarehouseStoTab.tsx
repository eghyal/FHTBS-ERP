import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  Send,
  RefreshCw,
  Calendar,
  Scale,
  Package,
  Clock,
  ShieldCheck,
  RotateCcw,
  Plus,
  Trash2,
  Layers,
  FileText,
  ChevronDown,
  ChevronUp,
  Edit3,
  Cpu,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useToast } from "@/contexts/ToastContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/Table";
import { AuthorizeDocModal } from "@/components/erp/AuthorizeDocModal";
import { ReviseDocModal } from "@/components/erp/ReviseDocModal";
import { hasGodMode } from "@/utils/permissions";
import { isValidDailyAuthKey } from "@/utils/auth";
import { cn, formatIDR } from "@/utils/format";
import type { WarehouseInventoryItem } from "./StockTable";

type StoLineType = "RAW_MATERIAL" | "WIP_WOT";
type CanonicalStoStatus = "DRAFTED" | "PENDING_FINANCE" | "REVISION" | "AUTHORIZED";

interface StoCatalogItem {
  item_id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  category: string;
  uom: string;
  unit_price: number;
  erp_free_stock: number;
  allocated_stock: number;
  erp_physical_qty: number;
}

interface WotMaterialOption {
  item_id: string;
  item_code: string;
  item_name: string;
  item_type: string;
  category: string;
  uom: string;
  unit_price: number;
  bom_required_qty: number;
  dispatched_qty: number;
  expected_wip_qty: number;
}

interface ActiveWotOption {
  wot_id: string;
  wot_number: string;
  project_id: string;
  spk_number: string;
  project_name: string;
  customer_name: string;
  wot_qty: number;
  wot_status: string;
  materials: WotMaterialOption[];
}

interface StoFormRow {
  row_key: string;
  line_type: StoLineType;
  wot_id: string;
  wot_number: string;
  project_id: string;
  spk_number: string;
  item_id: string;
  item_code: string;
  item_name: string;
  category: string;
  uom: string;
  unit_price: number;
  erp_physical_qty: number;
  real_physical_qty: string;
  notes: string;
}

interface StoSessionItemRecord {
  id: string;
  sto_id: string;
  line_type?: StoLineType;
  wot_id?: string | null;
  wot_number?: string | null;
  project_id?: string | null;
  spk_number?: string | null;
  item_id: string;
  item_code: string;
  item_name: string;
  item_type?: string;
  category?: string;
  uom: string;
  unit_price: number;
  erp_physical_qty: number;
  erp_free_stock?: number;
  allocated_stock?: number;
  real_physical_qty: number;
  variance_qty: number;
  variance_value: number;
  notes?: string;
}

interface StoSessionDocument {
  id: string;
  sto_number: string;
  period_key: string;
  opname_date: string;
  status: string;
  canonical_status: CanonicalStoStatus;
  scope_type?: string;
  total_sku_counted: number;
  discrepancy_sku_count: number;
  net_variance_value: number;
  total_gain_value?: number;
  total_loss_value?: number;
  notes?: string;
  reference_note?: string;
  created_by?: string;
  created_at?: string;
  spv_authorized_by?: string | null;
  spv_authorized_at?: string | null;
  warehouse_authorized_by?: string | null;
  warehouse_authorized_at?: string | null;
  authorized_by?: string | null;
  authorized_at?: string | null;
  revision_note?: string | null;
  revised_by?: string | null;
  revised_at?: string | null;
  journal_entry_number?: string | null;
  raw_item_count?: number;
  wip_item_count?: number;
  items: StoSessionItemRecord[];
}

interface WarehouseStoTabProps {
  inventory: WarehouseInventoryItem[];
  user: any;
  onRefreshInventory: () => void;
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function isExcludedFinishedOrMachine(item: {
  type?: string | null;
  item_type?: string | null;
  item_code?: string | null;
  category?: string | null;
  machine_category?: string | null;
}): boolean {
  const t = String(item.type || "").trim().toUpperCase();
  const it = String(item.item_type || "").trim().toUpperCase();
  const code = String(item.item_code || "").trim().toUpperCase();
  const cat = String(item.category || "").trim().toUpperCase();
  const isMachine =
    t === "MACHINE" ||
    it === "MACHINE" ||
    Boolean(item.machine_category) ||
    code.startsWith("MC - ") ||
    code.startsWith("MC-") ||
    cat.includes("MACHIN");
  const isFg =
    t === "FINISH_GOOD" ||
    t === "FINISHED" ||
    it === "FINISH_GOOD" ||
    it === "FINISHED" ||
    cat === "FINISH_GOOD" ||
    cat === "FINISHED" ||
    code.startsWith("FG - ") ||
    code.startsWith("FG-");
  return isMachine || isFg;
}

export const WarehouseStoTab: React.FC<WarehouseStoTabProps> = ({
  inventory,
  user,
  onRefreshInventory,
}) => {
  const { showToast } = useToast();

  // Sub-tabs matching BOM & General Request pattern
  const [subTab, setSubTab] = useState<"FORM" | "QUEUE">("FORM");

  // Server data
  const [sessions, setSessions] = useState<StoSessionDocument[]>([]);
  const [serverCatalog, setServerCatalog] = useState<StoCatalogItem[]>([]);
  const [activeWots, setActiveWots] = useState<ActiveWotOption[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  // Opname Form State (On-demand, no month dropdown selector)
  const [editingStoId, setEditingStoId] = useState<string | null>(null);
  const [editingStoNumber, setEditingStoNumber] = useState<string | null>(null);
  const [editingRevisionNote, setEditingRevisionNote] = useState<string | null>(null);
  const [opnameDate, setOpnameDate] = useState<string>(getTodayIsoDate());
  const [sessionNotes, setSessionNotes] = useState<string>("");
  const [formRows, setFormRows] = useState<StoFormRow[]>([]);
  const [categoryLoaderValue, setCategoryLoaderValue] = useState<string>("RAW");
  const [wotLoaderValue, setWotLoaderValue] = useState<string>("");
  const [isSubmittingForm, setIsSubmittingForm] = useState<boolean>(false);

  // Queue Filter & Expand State
  const [queueFilter, setQueueFilter] = useState<
    "ALL" | "DRAFTED" | "PENDING_FINANCE" | "REVISION" | "AUTHORIZED"
  >("ALL");
  const [queueSearch, setQueueSearch] = useState<string>("");
  const [expandedStoId, setExpandedStoId] = useState<string | null>(null);

  // Two-Stage Authorization & Revision Modals
  const [authModalState, setAuthModalState] = useState<{
    isOpen: boolean;
    stage: "SPV" | "FINANCE";
    doc: StoSessionDocument | null;
  }>({ isOpen: false, stage: "SPV", doc: null });
  const [isAuthorizing, setIsAuthorizing] = useState<boolean>(false);

  const [reviseModalDoc, setReviseModalDoc] = useState<StoSessionDocument | null>(null);
  const [isRevising, setIsRevising] = useState<boolean>(false);

  // Role & Permission checks
  const userRole = String(user?.role || "").toUpperCase();
  const userLevel = String(user?.level || "STAFF").toUpperCase();
  const isGodOrExec =
    hasGodMode(user) ||
    ["FC", "BOD", "DIRECTOR", "ADMIN", "SUPERADMIN", "SUPER_ADMIN"].includes(userRole) ||
    userLevel === "SUPER_ADMIN";

  const canAuthorizeSpv =
    isGodOrExec ||
    (["WAREHOUSE", "LOGISTICS"].includes(userRole) &&
      ["SUPERVISOR", "MANAGER"].includes(userLevel));

  const canAuthorizeFinance =
    isGodOrExec || userRole === "FINANCE";

  const canSubmitForm =
    isGodOrExec || userRole === "WAREHOUSE" || userRole === "LOGISTICS";

  // Countable Raw Materials & Non-FG catalog (strictly excludes Finished Goods & Machines)
  const rawMaterialCatalog: StoCatalogItem[] = useMemo(() => {
    if (serverCatalog.length > 0) {
      return serverCatalog.filter((c) => !isExcludedFinishedOrMachine(c));
    }
    return inventory
      .filter((item) => !isExcludedFinishedOrMachine(item))
      .map((item) => {
        const free = Number(item.free_stock ?? 0);
        const alloc = Number(item.allocated_stock ?? item.reserved_qty ?? 0);
        const phys = Number(item.physical_qty ?? free + alloc);
        return {
          item_id: item.id,
          item_code: item.item_code,
          item_name: item.name,
          item_type: item.type || "RAW",
          category: item.category || item.type || "RAW",
          uom: item.uom || "PCS",
          unit_price: Number(item.unit_price ?? 0),
          erp_free_stock: free,
          allocated_stock: alloc,
          erp_physical_qty: phys,
        };
      });
  }, [serverCatalog, inventory]);

  const rawCatalogMap = useMemo(
    () => new Map(rawMaterialCatalog.map((c) => [c.item_id, c])),
    [rawMaterialCatalog]
  );

  const activeWotMap = useMemo(
    () => new Map(activeWots.map((w) => [String(w.wot_id), w])),
    [activeWots]
  );

  const fetchStoData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch("/api/inventory/sto", {}, user?.username);
      if (res.ok && res.data) {
        const loadedSessions: StoSessionDocument[] = Array.isArray(res.data.sessions)
          ? res.data.sessions
          : [];
        setSessions(loadedSessions);
        if (Array.isArray(res.data.catalog_items)) {
          setServerCatalog(res.data.catalog_items);
        }
        if (Array.isArray(res.data.active_wots)) {
          setActiveWots(res.data.active_wots);
          if (res.data.active_wots.length > 0) {
            setWotLoaderValue((prev) => prev || String(res.data.active_wots[0].wot_id));
          }
        }
        if (loadedSessions.length > 0) {
          setExpandedStoId((prev) => prev || loadedSessions[0].id);
        }
      } else {
        showToast(res.error || "Failed to load Stock Opname records.", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Unable to reach Stock Opname service.", "error");
    } finally {
      setIsLoading(false);
    }
  }, [user?.username, showToast]);

  useEffect(() => {
    fetchStoData();
  }, [fetchStoData]);

  // Add a single Raw Material row
  const handleAddRawMaterialRow = useCallback(() => {
    const firstItem = rawMaterialCatalog[0];
    if (!firstItem) {
      showToast("No non-FG Raw Materials available in the catalog.", "error");
      return;
    }
    setFormRows((prev) => [
      ...prev,
      {
        row_key: `ROW-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        line_type: "RAW_MATERIAL",
        wot_id: "",
        wot_number: "",
        project_id: "",
        spk_number: "",
        item_id: firstItem.item_id,
        item_code: firstItem.item_code,
        item_name: firstItem.item_name,
        category: firstItem.category || firstItem.item_type || "RAW",
        uom: firstItem.uom || "PCS",
        unit_price: Number(firstItem.unit_price || 0),
        erp_physical_qty: Number(firstItem.erp_physical_qty || 0),
        real_physical_qty: String(firstItem.erp_physical_qty ?? 0),
        notes: "",
      },
    ]);
  }, [rawMaterialCatalog, showToast]);

  // Add a single WOT-linked WIP row
  const handleAddWipWotRow = useCallback(() => {
    const defaultWot = activeWots[0];
    const defaultWotMat = defaultWot?.materials?.[0];
    const fallbackItem = rawMaterialCatalog[0];

    const chosenItem = defaultWotMat || fallbackItem;
    if (!chosenItem) {
      showToast("No materials available to record WIP.", "error");
      return;
    }

    const expectedQty =
      defaultWotMat !== undefined
        ? Number(defaultWotMat.expected_wip_qty ?? 0)
        : 0;

    setFormRows((prev) => [
      ...prev,
      {
        row_key: `ROW-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        line_type: "WIP_WOT",
        wot_id: defaultWot?.wot_id || "",
        wot_number: defaultWot?.wot_number || "",
        project_id: defaultWot?.project_id || "",
        spk_number: defaultWot?.spk_number || "",
        item_id: chosenItem.item_id,
        item_code: chosenItem.item_code,
        item_name: chosenItem.item_name,
        category: chosenItem.category || chosenItem.item_type || "WIP",
        uom: chosenItem.uom || "PCS",
        unit_price: Number(chosenItem.unit_price || 0),
        erp_physical_qty: expectedQty,
        real_physical_qty: String(expectedQty),
        notes: "",
      },
    ]);
  }, [activeWots, rawMaterialCatalog, showToast]);

  // Auto-load Raw Materials by Category
  const handleLoadCategoryItems = () => {
    const targetCat = categoryLoaderValue.toUpperCase();
    const matching = rawMaterialCatalog.filter((c) => {
      const code = (c.item_code || "").toUpperCase();
      const cat = (c.category || c.item_type || "").toUpperCase();
      if (targetCat === "ALL_NON_FG") return true;
      if (targetCat === "RAW") {
        return (
          cat === "RAW" ||
          code.startsWith("RW") ||
          code.startsWith("RM") ||
          (!code.startsWith("CS") && !code.startsWith("SP") && !code.startsWith("TL"))
        );
      }
      if (targetCat === "CONSUMABLE") {
        return cat === "CONSUMABLE" || code.startsWith("CS");
      }
      if (targetCat === "SPAREPART") {
        return cat === "SPAREPART" || code.startsWith("SP");
      }
      if (targetCat === "TOOL") {
        return cat === "TOOL" || code.startsWith("TL");
      }
      return cat === targetCat;
    });

    if (matching.length === 0) {
      showToast("No items found in the selected category.", "info");
      return;
    }

    const existingRawIds = new Set(
      formRows.filter((r) => r.line_type === "RAW_MATERIAL").map((r) => r.item_id)
    );

    const newRows: StoFormRow[] = matching
      .filter((m) => !existingRawIds.has(m.item_id))
      .map((m) => ({
        row_key: `ROW-${m.item_id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        line_type: "RAW_MATERIAL" as const,
        wot_id: "",
        wot_number: "",
        project_id: "",
        spk_number: "",
        item_id: m.item_id,
        item_code: m.item_code,
        item_name: m.item_name,
        category: m.category || m.item_type || "RAW",
        uom: m.uom || "PCS",
        unit_price: Number(m.unit_price || 0),
        erp_physical_qty: Number(m.erp_physical_qty || 0),
        real_physical_qty: String(m.erp_physical_qty ?? 0),
        notes: "",
      }));

    if (newRows.length === 0) {
      showToast("All items from this category are already in the form.", "info");
      return;
    }

    setFormRows((prev) => [...prev, ...newRows]);
    showToast(`Loaded ${newRows.length} warehouse material SKU(s).`, "success");
  };

  // Auto-load WIP Materials from selected WOT
  const handleLoadWotMaterials = () => {
    if (!wotLoaderValue) {
      showToast("Select an active WOT first.", "error");
      return;
    }
    const wot = activeWotMap.get(String(wotLoaderValue));
    if (!wot) {
      showToast("Selected WOT not found.", "error");
      return;
    }
    if (!wot.materials || wot.materials.length === 0) {
      showToast(
        `WOT ${wot.wot_number} has no BOM materials pre-registered. Use '+ Add WIP on WOT' to pick materials manually.`,
        "info"
      );
      return;
    }

    const existingKeys = new Set(
      formRows
        .filter((r) => r.line_type === "WIP_WOT")
        .map((r) => `${r.wot_id}::${r.item_id}`)
    );

    const newRows: StoFormRow[] = wot.materials
      .filter((m) => !existingKeys.has(`${wot.wot_id}::${m.item_id}`))
      .map((m) => ({
        row_key: `ROW-WIP-${wot.wot_id}-${m.item_id}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        line_type: "WIP_WOT" as const,
        wot_id: wot.wot_id,
        wot_number: wot.wot_number,
        project_id: wot.project_id,
        spk_number: wot.spk_number,
        item_id: m.item_id,
        item_code: m.item_code,
        item_name: m.item_name,
        category: m.category || "WIP",
        uom: m.uom || "PCS",
        unit_price: Number(m.unit_price || 0),
        erp_physical_qty: Number(m.expected_wip_qty || 0),
        real_physical_qty: String(m.expected_wip_qty ?? 0),
        notes: "",
      }));

    if (newRows.length === 0) {
      showToast(`All BOM materials for WOT ${wot.wot_number} are already in the form.`, "info");
      return;
    }

    setFormRows((prev) => [...prev, ...newRows]);
    showToast(
      `Loaded ${newRows.length} WIP material(s) for WOT ${wot.wot_number}.`,
      "success"
    );
  };

  const handleRowLineTypeChange = (rowKey: string, nextType: StoLineType) => {
    setFormRows((prev) =>
      prev.map((row) => {
        if (row.row_key !== rowKey) return row;
        if (nextType === "RAW_MATERIAL") {
          const cat = rawCatalogMap.get(row.item_id) || rawMaterialCatalog[0];
          const bookQty = Number(cat?.erp_physical_qty ?? 0);
          return {
            ...row,
            line_type: "RAW_MATERIAL",
            wot_id: "",
            wot_number: "",
            project_id: "",
            spk_number: "",
            item_id: cat?.item_id || row.item_id,
            item_code: cat?.item_code || row.item_code,
            item_name: cat?.item_name || row.item_name,
            uom: cat?.uom || row.uom,
            unit_price: Number(cat?.unit_price ?? row.unit_price),
            erp_physical_qty: bookQty,
            real_physical_qty: String(bookQty),
          };
        } else {
          const defaultWot = activeWots[0];
          const wotMat =
            defaultWot?.materials?.find((m) => m.item_id === row.item_id) ||
            defaultWot?.materials?.[0];
          const cat = wotMat || rawCatalogMap.get(row.item_id) || rawMaterialCatalog[0];
          const expectedWip =
            wotMat !== undefined ? Number(wotMat.expected_wip_qty || 0) : 0;
          return {
            ...row,
            line_type: "WIP_WOT",
            wot_id: defaultWot?.wot_id || "",
            wot_number: defaultWot?.wot_number || "",
            project_id: defaultWot?.project_id || "",
            spk_number: defaultWot?.spk_number || "",
            item_id: cat?.item_id || row.item_id,
            item_code: cat?.item_code || row.item_code,
            item_name: cat?.item_name || row.item_name,
            uom: cat?.uom || row.uom,
            unit_price: Number(cat?.unit_price ?? row.unit_price),
            erp_physical_qty: expectedWip,
            real_physical_qty: String(expectedWip),
          };
        }
      })
    );
  };

  const handleRowWotChange = (rowKey: string, nextWotId: string) => {
    const matchedWot = activeWotMap.get(String(nextWotId));
    setFormRows((prev) =>
      prev.map((row) => {
        if (row.row_key !== rowKey) return row;
        const wotMat =
          matchedWot?.materials?.find((m) => m.item_id === row.item_id) ||
          matchedWot?.materials?.[0];
        const nextItem = wotMat || rawCatalogMap.get(row.item_id);
        const expectedQty =
          wotMat !== undefined ? Number(wotMat.expected_wip_qty || 0) : 0;
        return {
          ...row,
          wot_id: matchedWot?.wot_id || nextWotId,
          wot_number: matchedWot?.wot_number || nextWotId,
          project_id: matchedWot?.project_id || "",
          spk_number: matchedWot?.spk_number || "",
          item_id: nextItem?.item_id || row.item_id,
          item_code: nextItem?.item_code || row.item_code,
          item_name: nextItem?.item_name || row.item_name,
          uom: nextItem?.uom || row.uom,
          unit_price: Number(nextItem?.unit_price ?? row.unit_price),
          erp_physical_qty: expectedQty,
          real_physical_qty: String(expectedQty),
        };
      })
    );
  };

  const handleRowItemChange = (rowKey: string, nextItemId: string) => {
    setFormRows((prev) =>
      prev.map((row) => {
        if (row.row_key !== rowKey) return row;
        const cat = rawCatalogMap.get(nextItemId);
        if (!cat) return row;

        if (row.line_type === "WIP_WOT") {
          const wot = activeWotMap.get(String(row.wot_id));
          const wotMat = wot?.materials?.find((m) => m.item_id === nextItemId);
          const expectedQty = Number(wotMat?.expected_wip_qty ?? 0);
          return {
            ...row,
            item_id: cat.item_id,
            item_code: cat.item_code,
            item_name: cat.item_name,
            category: cat.category || cat.item_type || "WIP",
            uom: cat.uom || "PCS",
            unit_price: Number(wotMat?.unit_price ?? cat.unit_price ?? 0),
            erp_physical_qty: expectedQty,
            real_physical_qty: String(expectedQty),
          };
        }

        const bookQty = Number(cat.erp_physical_qty || 0);
        return {
          ...row,
          item_id: cat.item_id,
          item_code: cat.item_code,
          item_name: cat.item_name,
          category: cat.category || cat.item_type || "RAW",
          uom: cat.uom || "PCS",
          unit_price: Number(cat.unit_price || 0),
          erp_physical_qty: bookQty,
          real_physical_qty: String(bookQty),
        };
      })
    );
  };

  const handleRemoveRow = (rowKey: string) => {
    setFormRows((prev) => prev.filter((r) => r.row_key !== rowKey));
  };

  const handleResetForm = () => {
    setEditingStoId(null);
    setEditingStoNumber(null);
    setEditingRevisionNote(null);
    setOpnameDate(getTodayIsoDate());
    setSessionNotes("");
    setFormRows([]);
  };

  // Load an existing DRAFTED or REVISION document into the Opname Form for editing/resubmission
  const handleEditDocumentInForm = (doc: StoSessionDocument) => {
    setEditingStoId(doc.id);
    setEditingStoNumber(doc.sto_number);
    setEditingRevisionNote(doc.revision_note || null);
    setOpnameDate(doc.opname_date ? String(doc.opname_date).slice(0, 10) : getTodayIsoDate());
    setSessionNotes(doc.notes || "");

    const loadedRows: StoFormRow[] = (doc.items || []).map((it, idx) => ({
      row_key: `EDIT-${it.id || idx}-${Date.now()}`,
      line_type:
        String(it.line_type || "RAW_MATERIAL").toUpperCase() === "WIP_WOT"
          ? "WIP_WOT"
          : "RAW_MATERIAL",
      wot_id: it.wot_id || "",
      wot_number: it.wot_number || "",
      project_id: it.project_id || "",
      spk_number: it.spk_number || "",
      item_id: it.item_id,
      item_code: it.item_code,
      item_name: it.item_name,
      category: it.category || it.item_type || "RAW",
      uom: it.uom || "PCS",
      unit_price: Number(it.unit_price || 0),
      erp_physical_qty: Number(it.erp_physical_qty || 0),
      real_physical_qty: String(it.real_physical_qty ?? it.erp_physical_qty ?? 0),
      notes: it.notes || "",
    }));

    setFormRows(loadedRows);
    setSubTab("FORM");
  };

  // Live Form Summary
  const formSummary = useMemo(() => {
    let rawCount = 0;
    let wipCount = 0;
    let discrepancyCount = 0;
    let netVarianceValue = 0;

    formRows.forEach((r) => {
      if (r.line_type === "WIP_WOT") wipCount++;
      else rawCount++;

      const phys =
        r.real_physical_qty !== "" && !isNaN(Number(r.real_physical_qty))
          ? Number(r.real_physical_qty)
          : r.erp_physical_qty;
      const varQty = phys - r.erp_physical_qty;
      const varVal = varQty * r.unit_price;

      if (Math.abs(varQty) > 0.0001) {
        discrepancyCount++;
        netVarianceValue += varVal;
      }
    });

    return {
      totalRows: formRows.length,
      rawCount,
      wipCount,
      discrepancyCount,
      netVarianceValue,
    };
  }, [formRows]);

  // Submit or Resubmit Opname Form
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formRows.length === 0) {
      showToast(
        "Add at least one Raw Material or WOT WIP item before submitting.",
        "error"
      );
      return;
    }

    for (const row of formRows) {
      if (row.line_type === "WIP_WOT" && !row.wot_id && !row.wot_number.trim()) {
        showToast(
          `Please select or enter a WOT number for WIP material ${row.item_code}.`,
          "error"
        );
        return;
      }
    }

    setIsSubmittingForm(true);
    try {
      const payload = {
        sto_id: editingStoId || undefined,
        opname_date: opnameDate,
        notes: sessionNotes.trim(),
        items: formRows.map((r) => ({
          line_type: r.line_type,
          wot_id: r.line_type === "WIP_WOT" ? r.wot_id : null,
          wot_number: r.line_type === "WIP_WOT" ? r.wot_number : null,
          project_id: r.line_type === "WIP_WOT" ? r.project_id : null,
          spk_number: r.line_type === "WIP_WOT" ? r.spk_number : null,
          item_id: r.item_id,
          erp_physical_qty: r.erp_physical_qty,
          real_physical_qty:
            r.real_physical_qty !== "" && !isNaN(Number(r.real_physical_qty))
              ? Number(r.real_physical_qty)
              : r.erp_physical_qty,
          unit_price: r.unit_price,
          notes: r.notes,
        })),
      };

      const res = await apiFetch(
        "/api/inventory/sto",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        user?.username
      );

      if (res.ok && res.data) {
        showToast(
          editingStoId
            ? `Stock Opname ${res.data.sto_number} resubmitted for SPV/Manager authorization.`
            : `Stock Opname ${res.data.sto_number} submitted. Awaiting Warehouse SPV/Manager PIN.`,
          "success"
        );
        handleResetForm();
        await fetchStoData();
        setExpandedStoId(res.data.sto_id);
        setSubTab("QUEUE");
      } else {
        showToast(res.error || "Failed to submit Stock Opname form.", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Network error while submitting Stock Opname.", "error");
    } finally {
      setIsSubmittingForm(false);
    }
  };

  // Stage 1 (SPV) or Stage 2 (Finance) Daily PIN Authorization
  const handleConfirmAuthorize = async (pin: string) => {
    const doc = authModalState.doc;
    if (!doc) return;

    if (!isValidDailyAuthKey(user?.username, pin)) {
      showToast("Invalid Daily Authorization PIN.", "error");
      return;
    }

    setIsAuthorizing(true);
    try {
      const endpoint =
        authModalState.stage === "SPV"
          ? `/api/inventory/sto/${encodeURIComponent(doc.id)}/authorize-spv`
          : `/api/inventory/sto/${encodeURIComponent(doc.id)}/authorize`;

      const res = await apiFetch(
        endpoint,
        {
          method: "POST",
          body: JSON.stringify({ pin, action: "AUTHORIZE" }),
        },
        user?.username
      );

      if (res.ok) {
        if (authModalState.stage === "SPV") {
          showToast(
            `${doc.sto_number} authorized by Warehouse SPV/Manager. Forwarded to Finance.`,
            "success"
          );
        } else {
          showToast(
            `${doc.sto_number} authorized by Finance. Inventory & General Ledger updated.`,
            "success"
          );
          onRefreshInventory();
        }
        setAuthModalState({ isOpen: false, stage: "SPV", doc: null });
        await fetchStoData();
      } else {
        showToast(res.error || "Authorization failed.", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Network error during authorization.", "error");
    } finally {
      setIsAuthorizing(false);
    }
  };

  // Return for Revision
  const handleConfirmRevise = async (note: string) => {
    if (!reviseModalDoc) return;
    setIsRevising(true);
    try {
      const res = await apiFetch(
        `/api/inventory/sto/${encodeURIComponent(reviseModalDoc.id)}/revise`,
        {
          method: "POST",
          body: JSON.stringify({ revision_note: note }),
        },
        user?.username
      );
      if (res.ok) {
        showToast(
          `${reviseModalDoc.sto_number} returned for revision.`,
          "info"
        );
        setReviseModalDoc(null);
        await fetchStoData();
      } else {
        showToast(res.error || "Failed to return document for revision.", "error");
      }
    } catch (e) {
      console.error(e);
      showToast("Network error while returning document.", "error");
    } finally {
      setIsRevising(false);
    }
  };

  // Queue counts & filtered list
  const queueCounts = useMemo(() => {
    return {
      ALL: sessions.length,
      DRAFTED: sessions.filter((s) => s.canonical_status === "DRAFTED").length,
      PENDING_FINANCE: sessions.filter((s) => s.canonical_status === "PENDING_FINANCE").length,
      REVISION: sessions.filter((s) => s.canonical_status === "REVISION").length,
      AUTHORIZED: sessions.filter((s) => s.canonical_status === "AUTHORIZED").length,
    };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return sessions.filter((s) => {
      if (queueFilter !== "ALL" && s.canonical_status !== queueFilter) {
        return false;
      }
      if (!q) return true;
      const matchesHeader =
        s.sto_number.toLowerCase().includes(q) ||
        (s.notes || "").toLowerCase().includes(q) ||
        (s.created_by || "").toLowerCase().includes(q);
      const matchesItems = (s.items || []).some(
        (it) =>
          (it.item_code || "").toLowerCase().includes(q) ||
          (it.item_name || "").toLowerCase().includes(q) ||
          (it.wot_number || "").toLowerCase().includes(q)
      );
      return matchesHeader || matchesItems;
    });
  }, [sessions, queueFilter, queueSearch]);

  const renderStatusBadge = (status: CanonicalStoStatus) => {
    if (status === "AUTHORIZED") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3 h-3" />
          Authorized
        </span>
      );
    }
    if (status === "PENDING_FINANCE") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-stone-100 text-stone-800 border border-stone-300">
          <Clock className="w-3 h-3" />
          Pending Finance PIN
        </span>
      );
    }
    if (status === "REVISION") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
          <AlertTriangle className="w-3 h-3" />
          Needs Revision
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
        <ShieldCheck className="w-3 h-3" />
        Awaiting SPV PIN
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Sub-Navigation Bar (Form vs Ongoing & History Queue) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-stone-200 rounded-xl p-2.5 shadow-2xs">
        <div className="inline-flex items-center gap-1 p-1 bg-stone-100 border border-stone-200/80 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setSubTab("FORM")}
            className={cn(
              "px-3.5 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5",
              subTab === "FORM"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-600 hover:text-stone-900"
            )}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{editingStoId ? `REVISE ${editingStoNumber}` : "OPNAME SUBMISSION FORM"}</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("QUEUE")}
            className={cn(
              "px-3.5 py-1.5 rounded-md text-xs font-bold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1.5",
              subTab === "QUEUE"
                ? "bg-white text-stone-900 shadow-2xs"
                : "text-stone-600 hover:text-stone-900"
            )}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>APPROVAL QUEUE &amp; HISTORY</span>
            <span className="font-mono tabular-nums text-[11px] px-1.5 py-0.2 rounded bg-stone-200/70 text-stone-700">
              {sessions.length}
            </span>
            {(queueCounts.DRAFTED > 0 || queueCounts.PENDING_FINANCE > 0) && (
              <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-bold">
                {queueCounts.DRAFTED + queueCounts.PENDING_FINANCE} active
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-stone-500">
          <span className="hidden md:inline">
            Scope: Raw Materials &amp; WIP on WOT (Finished Goods excluded)
          </span>
          <Button
            size="icon-sm"
            variant="secondary"
            onClick={fetchStoData}
            disabled={isLoading}
            title="Refresh Stock Opname Data"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* =====================================================================
          SUB-TAB 1: ON-DEMAND STOCK OPNAME SUBMISSION FORM
         ===================================================================== */}
      {subTab === "FORM" && (
        <form onSubmit={handleSubmitForm} className="space-y-4">
          {editingStoId && (
            <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Editing Stock Opname {editingStoNumber}
                  </div>
                  {editingRevisionNote && (
                    <div className="text-amber-800 mt-0.5">
                      Reviewer Revision Note: <span className="font-medium">{editingRevisionNote}</span>
                    </div>
                  )}
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={handleResetForm}
              >
                Cancel Edit
              </Button>
            </div>
          )}

          {/* Form Header & Quick Loaders */}
          <div className="bg-white border border-stone-200 rounded-2xl p-4 shadow-2xs space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Opname Date (On-Demand)
                </label>
                <Input
                  type="date"
                  required
                  value={opnameDate}
                  onChange={(e) => setOpnameDate(e.target.value)}
                  leftIcon={<Calendar className="w-3.5 h-3.5" />}
                  className="h-9 text-xs font-mono"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                  Opname Remarks / Area Reference
                </label>
                <Input
                  type="text"
                  placeholder="e.g., Weekly steel rack audit & WOT shopfloor WIP verification..."
                  value={sessionNotes}
                  onChange={(e) => setSessionNotes(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {/* Row Builders & Batch Loaders */}
            <div className="pt-3 border-t border-stone-100 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={handleAddRawMaterialRow}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  Add Raw Material
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={handleAddWipWotRow}
                  leftIcon={<Cpu className="w-3.5 h-3.5" />}
                >
                  Add WIP on WOT
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Batch Load by Warehouse Category */}
                <div className="flex items-center gap-1.5 bg-stone-50 border border-stone-200/80 rounded-lg p-1">
                  <select
                    value={categoryLoaderValue}
                    onChange={(e) => setCategoryLoaderValue(e.target.value)}
                    className="h-7 px-2 text-xs font-medium bg-white border border-stone-200 rounded-md text-stone-800 outline-none"
                  >
                    <option value="RAW">Category: Raw Materials</option>
                    <option value="CONSUMABLE">Category: Consumables</option>
                    <option value="SPAREPART">Category: Spareparts</option>
                    <option value="TOOL">Category: Tools</option>
                    <option value="ALL_NON_FG">All Non-FG Materials</option>
                  </select>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={handleLoadCategoryItems}
                  >
                    Load Category
                  </Button>
                </div>

                {/* Batch Load WIP Materials from Active WOT */}
                <div className="flex items-center gap-1.5 bg-stone-50 border border-stone-200/80 rounded-lg p-1">
                  <select
                    value={wotLoaderValue}
                    onChange={(e) => setWotLoaderValue(e.target.value)}
                    className="h-7 px-2 text-xs font-mono bg-white border border-stone-200 rounded-md text-stone-800 outline-none max-w-[220px]"
                  >
                    {activeWots.length === 0 ? (
                      <option value="">No active WOTs</option>
                    ) : (
                      activeWots.map((w) => (
                        <option key={w.wot_id} value={w.wot_id}>
                          {w.wot_number} · {w.project_name}
                        </option>
                      ))
                    )}
                  </select>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    disabled={activeWots.length === 0}
                    onClick={handleLoadWotMaterials}
                  >
                    Load WOT WIP
                  </Button>
                </div>
              </div>
            </div>
          </div>

          {/* Opname Form Line Items Table */}
          <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-2xs">
            <Table>
              <TableHeader>
                <TableRow hoverable={false}>
                  <TableHead className="w-36">Count Type</TableHead>
                  <TableHead className="w-52">WOT / Location</TableHead>
                  <TableHead>Material SKU &amp; Name (Non-FG)</TableHead>
                  <TableHead className="text-right w-32">Expected / Book</TableHead>
                  <TableHead className="text-right w-36">Physical Count</TableHead>
                  <TableHead className="text-right w-28">Variance</TableHead>
                  <TableHead className="text-right w-36">Variance Value</TableHead>
                  <TableHead className="w-48">Remarks</TableHead>
                  <TableHead className="w-12 text-center"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {formRows.length === 0 ? (
                  <TableEmpty
                    colSpan={9}
                    message="No items added yet. Click 'Add Raw Material', 'Add WIP on WOT', or use the quick loaders above."
                  />
                ) : (
                  formRows.map((row) => {
                    const physNum =
                      row.real_physical_qty !== "" && !isNaN(Number(row.real_physical_qty))
                        ? Number(row.real_physical_qty)
                        : row.erp_physical_qty;
                    const varQty = Math.round((physNum - row.erp_physical_qty) * 1000) / 1000;
                    const varVal = Math.round(varQty * row.unit_price * 100) / 100;
                    const hasVar = Math.abs(varQty) > 0.0001;
                    const selectedWot =
                      row.line_type === "WIP_WOT" ? activeWotMap.get(String(row.wot_id)) : null;

                    return (
                      <TableRow
                        key={row.row_key}
                        className={cn(hasVar && "bg-amber-50/30")}
                      >
                        {/* Count Type */}
                        <TableCell>
                          <select
                            value={row.line_type}
                            onChange={(e) =>
                              handleRowLineTypeChange(row.row_key, e.target.value as StoLineType)
                            }
                            className={cn(
                              "w-full h-8 px-2 text-xs font-semibold rounded-lg border outline-none",
                              row.line_type === "WIP_WOT"
                                ? "bg-stone-100 border-stone-300 text-stone-900"
                                : "bg-stone-50 border-stone-200 text-stone-800"
                            )}
                          >
                            <option value="RAW_MATERIAL">Raw Material</option>
                            <option value="WIP_WOT">WIP on WOT</option>
                          </select>
                        </TableCell>

                        {/* WOT Selector or Warehouse Stock Badge */}
                        <TableCell>
                          {row.line_type === "WIP_WOT" ? (
                            activeWots.length > 0 ? (
                              <select
                                value={row.wot_id}
                                onChange={(e) => handleRowWotChange(row.row_key, e.target.value)}
                                className="w-full h-8 px-2 text-xs font-mono font-semibold rounded-lg border border-stone-200 bg-white text-stone-900 outline-none focus:border-stone-900"
                              >
                                <option value="">Select WOT...</option>
                                {activeWots.map((w) => (
                                  <option key={w.wot_id} value={w.wot_id}>
                                    {w.wot_number} ({w.project_name})
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                placeholder="Enter WOT / SPK No..."
                                value={row.wot_number}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setFormRows((prev) =>
                                    prev.map((r) =>
                                      r.row_key === row.row_key
                                        ? { ...r, wot_number: val, wot_id: val }
                                        : r
                                    )
                                  );
                                }}
                                className="w-full h-8 px-2 text-xs font-mono rounded-lg border border-stone-200 bg-white text-stone-900 outline-none"
                              />
                            )
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-stone-100 text-stone-600">
                              <Package className="w-3 h-3 text-stone-400" />
                              Warehouse Stock
                            </span>
                          )}
                        </TableCell>

                        {/* Material Selector */}
                        <TableCell>
                          <select
                            value={row.item_id}
                            onChange={(e) => handleRowItemChange(row.row_key, e.target.value)}
                            className="w-full h-8 px-2 text-xs font-medium rounded-lg border border-stone-200 bg-white text-stone-900 outline-none focus:border-stone-900"
                          >
                            {rawMaterialCatalog.map((item) => {
                              const isWotBomItem =
                                selectedWot?.materials?.some((m) => m.item_id === item.item_id) ||
                                false;
                              return (
                                <option key={item.item_id} value={item.item_id}>
                                  {item.item_code} — {item.item_name}
                                  {isWotBomItem ? " [WOT BOM]" : ""}
                                </option>
                              );
                            })}
                          </select>
                        </TableCell>

                        {/* Expected / Book Qty */}
                        <TableCell className="text-right font-mono tabular-nums text-xs">
                          <span className="font-semibold text-stone-800">
                            {row.erp_physical_qty.toLocaleString("en-US")}
                          </span>{" "}
                          <span className="text-stone-400 text-[11px]">{row.uom}</span>
                        </TableCell>

                        {/* Actual Physical Count */}
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              required
                              value={row.real_physical_qty}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFormRows((prev) =>
                                  prev.map((r) =>
                                    r.row_key === row.row_key
                                      ? { ...r, real_physical_qty: val }
                                      : r
                                  )
                                );
                              }}
                              className={cn(
                                "w-24 h-8 px-2 text-right font-mono text-xs font-semibold tabular-nums rounded-lg border outline-none",
                                hasVar
                                  ? "bg-amber-50 border-amber-400 text-stone-950"
                                  : "bg-white border-stone-200 text-stone-900 focus:border-stone-900"
                              )}
                            />
                            <span className="text-[11px] font-mono text-stone-400 w-8 text-left">
                              {row.uom}
                            </span>
                          </div>
                        </TableCell>

                        {/* Variance Qty */}
                        <TableCell className="text-right font-mono tabular-nums text-xs">
                          {!hasVar ? (
                            <span className="text-stone-400">—</span>
                          ) : (
                            <span
                              className={cn(
                                "font-semibold",
                                varQty > 0 ? "text-emerald-700" : "text-rose-600"
                              )}
                            >
                              {varQty > 0 ? `+${varQty}` : varQty} {row.uom}
                            </span>
                          )}
                        </TableCell>

                        {/* Variance Value (IDR) */}
                        <TableCell className="text-right font-mono tabular-nums text-xs">
                          {!hasVar ? (
                            <span className="text-stone-400">—</span>
                          ) : (
                            <span
                              className={cn(
                                "font-semibold",
                                varVal > 0 ? "text-emerald-700" : "text-rose-600"
                              )}
                            >
                              {varVal > 0 ? "+" : ""}
                              {formatIDR(varVal)}
                            </span>
                          )}
                        </TableCell>

                        {/* Remarks */}
                        <TableCell>
                          <input
                            type="text"
                            placeholder={hasVar ? "Reason for variance..." : "Optional note..."}
                            value={row.notes}
                            onChange={(e) => {
                              const val = e.target.value;
                              setFormRows((prev) =>
                                prev.map((r) =>
                                  r.row_key === row.row_key ? { ...r, notes: val } : r
                                )
                              );
                            }}
                            className="w-full h-8 px-2.5 text-xs rounded-lg border border-stone-200 bg-white text-stone-800 placeholder:text-stone-400 outline-none focus:border-stone-900"
                          />
                        </TableCell>

                        {/* Remove Row */}
                        <TableCell className="text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(row.row_key)}
                            className="p-1.5 text-stone-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                            title="Remove row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>

            {/* Form Footer Summary & Submit Action */}
            <div className="px-4 py-3 bg-stone-50 border-t border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-stone-600">
                <div>
                  Rows:{" "}
                  <span className="font-mono font-bold text-stone-900">
                    {formSummary.totalRows}
                  </span>{" "}
                  <span className="text-stone-400">
                    ({formSummary.rawCount} Raw · {formSummary.wipCount} WOT WIP)
                  </span>
                </div>
                <div>
                  Discrepancies:{" "}
                  <span
                    className={cn(
                      "font-mono font-bold",
                      formSummary.discrepancyCount > 0 ? "text-amber-700" : "text-emerald-700"
                    )}
                  >
                    {formSummary.discrepancyCount}
                  </span>
                </div>
                <div>
                  Net Variance:{" "}
                  <span
                    className={cn(
                      "font-mono font-bold",
                      formSummary.netVarianceValue > 0
                        ? "text-emerald-700"
                        : formSummary.netVarianceValue < 0
                          ? "text-rose-600"
                          : "text-stone-900"
                    )}
                  >
                    {formSummary.netVarianceValue > 0 ? "+" : ""}
                    {formatIDR(formSummary.netVarianceValue)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {formRows.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={handleResetForm}
                  >
                    Clear Form
                  </Button>
                )}
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!canSubmitForm || formRows.length === 0 || isSubmittingForm}
                  isLoading={isSubmittingForm}
                  leftIcon={<Send className="w-3.5 h-3.5" />}
                >
                  {editingStoId
                    ? `Resubmit ${editingStoNumber}`
                    : "Submit Stock Opname for SPV Approval"}
                </Button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* =====================================================================
          SUB-TAB 2: ONGOING APPROVAL QUEUE & HISTORY
         ===================================================================== */}
      {subTab === "QUEUE" && (
        <div className="space-y-3">
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-stone-100 border border-stone-200 rounded-xl text-xs font-semibold">
              {(
                [
                  { id: "ALL", label: "All", count: queueCounts.ALL },
                  { id: "DRAFTED", label: "Awaiting SPV PIN", count: queueCounts.DRAFTED },
                  {
                    id: "PENDING_FINANCE",
                    label: "Pending Finance PIN",
                    count: queueCounts.PENDING_FINANCE,
                  },
                  { id: "REVISION", label: "Needs Revision", count: queueCounts.REVISION },
                  { id: "AUTHORIZED", label: "Authorized", count: queueCounts.AUTHORIZED },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setQueueFilter(f.id)}
                  className={cn(
                    "px-3 py-1 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5",
                    queueFilter === f.id
                      ? "bg-white text-stone-900 shadow-2xs"
                      : "text-stone-500 hover:text-stone-900"
                  )}
                >
                  <span>{f.label}</span>
                  <span className="font-mono tabular-nums text-[11px] text-stone-400">
                    {f.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="w-full sm:w-64">
              <Input
                type="text"
                placeholder="Search STO no, SKU, or WOT..."
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                leftIcon={<Search className="w-3.5 h-3.5" />}
                className="h-8 text-xs"
              />
            </div>
          </div>

          {/* Document Cards */}
          {filteredSessions.length === 0 ? (
            <div className="bg-white border border-stone-200 rounded-2xl p-10 text-center space-y-2">
              <Scale className="w-6 h-6 text-stone-400 mx-auto" />
              <div className="text-xs font-semibold text-stone-700">
                No Stock Opname submissions found
              </div>
              <div className="text-xs text-stone-500">
                Submit a new count anytime from the Opname Submission Form tab.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredSessions.map((doc) => {
                const isExpanded = expandedStoId === doc.id;
                const status = doc.canonical_status;
                const rawCount =
                  doc.raw_item_count ??
                  (doc.items || []).filter((i) => i.line_type !== "WIP_WOT").length;
                const wipCount =
                  doc.wip_item_count ??
                  (doc.items || []).filter((i) => i.line_type === "WIP_WOT").length;

                return (
                  <div
                    key={doc.id}
                    className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-2xs"
                  >
                    {/* Document Header Bar */}
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-stone-900">
                            {doc.sto_number}
                          </span>
                          {renderStatusBadge(status)}
                          <span className="text-xs font-mono text-stone-500">
                            Date: {String(doc.opname_date || "").slice(0, 10)}
                          </span>
                          {doc.journal_entry_number && (
                            <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-stone-100 text-stone-700 border border-stone-200">
                              GL: {doc.journal_entry_number}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
                          <span>
                            Submitted by:{" "}
                            <strong className="text-stone-700">
                              @{doc.created_by || "warehouse"}
                            </strong>
                          </span>
                          {doc.spv_authorized_by && (
                            <span>
                              SPV Approved:{" "}
                              <strong className="text-emerald-700">
                                @{doc.spv_authorized_by}
                              </strong>
                            </span>
                          )}
                          {doc.authorized_by && (
                            <span>
                              Finance Approved:{" "}
                              <strong className="text-emerald-700">
                                @{doc.authorized_by}
                              </strong>
                            </span>
                          )}
                          <span>
                            Items:{" "}
                            <strong className="font-mono text-stone-800">
                              {doc.total_sku_counted}
                            </strong>{" "}
                            ({rawCount} Raw · {wipCount} WOT WIP)
                          </span>
                          <span>
                            Net Variance:{" "}
                            <strong
                              className={cn(
                                "font-mono",
                                Number(doc.net_variance_value || 0) > 0
                                  ? "text-emerald-700"
                                  : Number(doc.net_variance_value || 0) < 0
                                    ? "text-rose-600"
                                    : "text-stone-800"
                              )}
                            >
                              {Number(doc.net_variance_value || 0) > 0 ? "+" : ""}
                              {formatIDR(Number(doc.net_variance_value || 0))}
                            </strong>
                          </span>
                        </div>

                        {doc.notes && (
                          <div className="text-xs text-stone-600 pt-0.5">
                            Note: {doc.notes}
                          </div>
                        )}

                        {status === "REVISION" && doc.revision_note && (
                          <div className="mt-1.5 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>
                              <strong>Revision Note:</strong> {doc.revision_note}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Workflow Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {/* Stage 1: Awaiting Warehouse SPV / Manager PIN */}
                        {status === "DRAFTED" && (
                          <>
                            {canSubmitForm && (
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => handleEditDocumentInForm(doc)}
                                leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                              >
                                Edit Form
                              </Button>
                            )}
                            {canAuthorizeSpv && (
                              <>
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  onClick={() => setReviseModalDoc(doc)}
                                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                                >
                                  Revise
                                </Button>
                                <Button
                                  size="xs"
                                  variant="primary"
                                  onClick={() =>
                                    setAuthModalState({
                                      isOpen: true,
                                      stage: "SPV",
                                      doc,
                                    })
                                  }
                                  leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                                >
                                  SPV Authorize (PIN)
                                </Button>
                              </>
                            )}
                          </>
                        )}

                        {/* Stage 2: Pending Finance PIN */}
                        {status === "PENDING_FINANCE" && (
                          <>
                            {(canAuthorizeFinance || canAuthorizeSpv) && (
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => setReviseModalDoc(doc)}
                                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                              >
                                Return for Revision
                              </Button>
                            )}
                            {canAuthorizeFinance && (
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() =>
                                  setAuthModalState({
                                    isOpen: true,
                                    stage: "FINANCE",
                                    doc,
                                  })
                                }
                                leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                              >
                                Finance Authorize &amp; Post GL
                              </Button>
                            )}
                          </>
                        )}

                        {/* Needs Revision: Load back into Opname Form */}
                        {status === "REVISION" && canSubmitForm && (
                          <Button
                            size="xs"
                            variant="primary"
                            onClick={() => handleEditDocumentInForm(doc)}
                            leftIcon={<Edit3 className="w-3.5 h-3.5" />}
                          >
                            Edit &amp; Resubmit in Form
                          </Button>
                        )}

                        <Button
                          size="xs"
                          variant="secondary"
                          onClick={() =>
                            setExpandedStoId((prev) => (prev === doc.id ? null : doc.id))
                          }
                          leftIcon={
                            isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )
                          }
                        >
                          {isExpanded ? "Hide Items" : "View Items"}
                        </Button>
                      </div>
                    </div>

                    {/* Expandable Line Items Table */}
                    {isExpanded && (
                      <div className="border-t border-stone-200 bg-stone-50/40">
                        <Table>
                          <TableHeader>
                            <TableRow hoverable={false}>
                              <TableHead>Type</TableHead>
                              <TableHead>WOT / Location</TableHead>
                              <TableHead>Material SKU &amp; Name</TableHead>
                              <TableHead className="text-right">Expected / Book</TableHead>
                              <TableHead className="text-right">Physical Count</TableHead>
                              <TableHead className="text-right">Variance</TableHead>
                              <TableHead className="text-right">Variance Value</TableHead>
                              <TableHead>Remarks</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {(doc.items || []).length === 0 ? (
                              <TableEmpty colSpan={8} message="No line items recorded." />
                            ) : (
                              (doc.items || []).map((item) => {
                                const isWip =
                                  String(item.line_type || "").toUpperCase() === "WIP_WOT";
                                const varQty = Number(item.variance_qty || 0);
                                const varVal = Number(item.variance_value || 0);
                                const hasVar = Math.abs(varQty) > 0.0001;

                                return (
                                  <TableRow
                                    key={item.id}
                                    className={cn(hasVar && "bg-amber-50/30")}
                                  >
                                    <TableCell>
                                      <span
                                        className={cn(
                                          "px-2 py-0.5 rounded text-[11px] font-semibold",
                                          isWip
                                            ? "bg-stone-100 text-stone-800 border border-stone-300"
                                            : "bg-stone-100 text-stone-700"
                                        )}
                                      >
                                        {isWip ? "WIP on WOT" : "Raw Material"}
                                      </span>
                                    </TableCell>
                                    <TableCell className="font-mono text-xs font-semibold text-stone-800">
                                      {isWip
                                        ? item.wot_number || item.spk_number || "WOT"
                                        : "Warehouse Stock"}
                                    </TableCell>
                                    <TableCell>
                                      <div className="font-mono text-xs font-semibold text-stone-900">
                                        {item.item_code}
                                      </div>
                                      <div className="text-xs text-stone-500">
                                        {item.item_name}
                                      </div>
                                    </TableCell>
                                    <TableCell className="text-right font-mono tabular-nums text-xs">
                                      {Number(item.erp_physical_qty || 0).toLocaleString("en-US")}{" "}
                                      {item.uom}
                                    </TableCell>
                                    <TableCell className="text-right font-mono tabular-nums text-xs font-semibold text-stone-900">
                                      {Number(item.real_physical_qty || 0).toLocaleString("en-US")}{" "}
                                      {item.uom}
                                    </TableCell>
                                    <TableCell className="text-right font-mono tabular-nums text-xs">
                                      {!hasVar ? (
                                        <span className="text-stone-400">—</span>
                                      ) : (
                                        <span
                                          className={cn(
                                            "font-semibold",
                                            varQty > 0 ? "text-emerald-700" : "text-rose-600"
                                          )}
                                        >
                                          {varQty > 0 ? `+${varQty}` : varQty} {item.uom}
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-right font-mono tabular-nums text-xs">
                                      {!hasVar ? (
                                        <span className="text-stone-400">—</span>
                                      ) : (
                                        <span
                                          className={cn(
                                            "font-semibold",
                                            varVal > 0 ? "text-emerald-700" : "text-rose-600"
                                          )}
                                        >
                                          {varVal > 0 ? "+" : ""}
                                          {formatIDR(varVal)}
                                        </span>
                                      )}
                                    </TableCell>
                                    <TableCell className="text-xs text-stone-600">
                                      {item.notes || "—"}
                                    </TableCell>
                                  </TableRow>
                                );
                              })
                            )}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Stage 1 (SPV) & Stage 2 (Finance) Daily PIN Authorization Modal */}
      {authModalState.doc && (
        <AuthorizeDocModal
          isOpen={authModalState.isOpen}
          onClose={() => {
            if (!isAuthorizing) {
              setAuthModalState({ isOpen: false, stage: "SPV", doc: null });
            }
          }}
          docType="Stock Opname"
          docNumber={authModalState.doc.sto_number}
          docId={authModalState.doc.id}
          subtitle={
            authModalState.stage === "SPV"
              ? "STAGE 1: WAREHOUSE SPV / MANAGER DAILY PIN"
              : "STAGE 2: FINANCE FINAL AUTHORIZATION & GL POSTING"
          }
          status={authModalState.doc.canonical_status}
          partnerLabel="Opname Date"
          partnerName={String(authModalState.doc.opname_date || "").slice(0, 10)}
          amount={Number(authModalState.doc.net_variance_value || 0)}
          approvalTitle={
            authModalState.stage === "SPV"
              ? "Warehouse Supervisor / Manager Verification"
              : "Finance Inventory & WIP Variance Posting"
          }
          approvalDescription={
            authModalState.stage === "SPV"
              ? "Enter your 6-digit Daily Auth Key to verify physical Raw Material and WOT WIP counts and forward this document to Finance."
              : "Enter your 6-digit Daily Auth Key to authorize stock adjustments and post variance journals to COA 1104 (Raw Material) and COA 1105 (WIP)."
          }
          submitLabel={
            authModalState.stage === "SPV"
              ? "Authorize & Forward to Finance"
              : "Authorize & Post GL"
          }
          themeVariant={authModalState.stage === "SPV" ? "amber" : "emerald"}
          isSubmitting={isAuthorizing}
          onAuthorize={handleConfirmAuthorize}
        />
      )}

      {/* Return for Revision Modal */}
      {reviseModalDoc && (
        <ReviseDocModal
          isOpen={Boolean(reviseModalDoc)}
          onClose={() => {
            if (!isRevising) setReviseModalDoc(null);
          }}
          docType="Stock Opname"
          docNumber={reviseModalDoc.sto_number}
          subtitle="RETURN TO WAREHOUSE STAFF FOR RECOUNT / REVISION"
          status={reviseModalDoc.canonical_status}
          partnerLabel="Opname Date"
          partnerName={String(reviseModalDoc.opname_date || "").slice(0, 10)}
          amount={Number(reviseModalDoc.net_variance_value || 0)}
          isSubmitting={isRevising}
          onRevise={handleConfirmRevise}
        />
      )}
    </div>
  );
};
