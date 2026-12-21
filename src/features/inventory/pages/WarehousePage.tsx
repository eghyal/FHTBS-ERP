import React, {
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
  useDeferredValue,
  startTransition,
  lazy,
  Suspense,
} from "react";
import { Button } from "@/shared/ui/Button";
import { apiFetch } from "@/utils/api";
import {
  Package,
  Search,
  Filter,
  Plus,
  RefreshCw,
  Settings2,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ShieldCheck,
  Cog,
  Boxes,
  Wrench,
  Check,
  Layers,
  FileText,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { MachineBopModal } from "@/features/inventory/components/MachineBopModal";
import { cn, parseCurrency } from "@/utils/format";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { PageHeader } from "@/shared/components/PageHeader";
import { ConfirmModal } from "@/shared/components/ConfirmModal";
import { Loader } from "@/shared/components/Loader";
import { Input } from "@/shared/ui/Input";
import { StatCard } from "@/shared/ui/StatCard";
import { Action, hasPermission, hasGodMode } from "@/utils/permissions";
import { WarehouseLabelModal } from "@/features/inventory/components/LabelModal";
import { WarehouseIntakeLabelsModal } from "@/features/inventory/components/IntakeLabelsModal";
import { WarehousePendingGrnTab } from "@/features/inventory/components/PendingGrnTab";
import { WarehouseReservationsTab } from "@/features/inventory/components/ReservationsTab";
import { WarehouseHistoryTab } from "@/features/inventory/components/HistoryTab";
import { WarehouseTerminalTab } from "@/features/inventory/components/TerminalTab";
import {
  WarehouseStockTable,
  type WarehouseInventoryItem,
} from "@/features/inventory/components/StockTable";
import { isValidDailyAuthKey } from "@/utils/auth";
import { AuthorizeDocModal } from "@/shared/erp/AuthorizeDocModal";
import { useInventoryLocal } from "@/hooks/useInventoryLocal";
import { AddItemModal } from "@/features/inventory/components/AddItemModal";
import { EditItemModal } from "@/features/inventory/components/EditItemModal";
import { StockAdjustModal } from "@/features/inventory/components/StockAdjustModal";
import { WarehouseStoTab } from "@/features/inventory/components/WarehouseStoTab";

const ScannerModal = lazy(() =>
  import("@/shared/components/ScannerModal").then((m) => ({
    default: m.ScannerModal,
  }))
);

const ASSET_FILTER_OPTIONS = [
  { id: "ALL", label: "All Items / SKUs", icon: Package },
  { id: "RAW", label: "Raw Materials", icon: Boxes },
  { id: "FINISH_GOOD", label: "Finished Goods", icon: ShieldCheck },
  { id: "MACHINE", label: "Machines", icon: Cog },
  { id: "TOOL", label: "Tools", icon: Wrench },
  { id: "CONSUMABLE", label: "Consumables", icon: CheckCircle2 },
  { id: "SPAREPART", label: "Spareparts", icon: Settings2 },
];

export default function Warehouse() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<
    "STOCK" | "HISTORY" | "TERMINAL" | "PENDING" | "RESERVATIONS" | "STO"
  >("STOCK");
  const [terminalMenu, setTerminalMenu] = useState<"CONSUMPTION" | "DISPATCH">(
    "CONSUMPTION"
  );
  const [draftDeliveries, setDraftDeliveries] = useState<any[]>([]);
  const [showUploadDnModal, setShowUploadDnModal] = useState(false);
  const [selectedDn, setSelectedDn] = useState<any>(null);

  const { user } = useAuth();
  const { showToast } = useToast();
  const { refreshScrollTrigger } = useSmoothScroll();
  const isWarehouseFullAccess =
    user?.role === "WAREHOUSE" ||
    user?.role === "FINANCE" ||
    user?.role === "FC" ||
    hasGodMode(user);
  const isQaQcUser = user?.role === "QA_QC" && !hasGodMode(user);
  const isEngineeringRestricted =
    user?.role === "ENGINEERING" && !hasGodMode(user);
  const isSalesRestricted =
    user?.role === "SALES" && !hasGodMode(user);
  const isRestrictedStockOnly = !isWarehouseFullAccess && !isQaQcUser;

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (
      tabParam === "PENDING" &&
      (isWarehouseFullAccess || isQaQcUser)
    ) {
      setActiveTab("PENDING");
    } else if (tabParam === "STO" && isWarehouseFullAccess) {
      setActiveTab("STO");
    } else if (isRestrictedStockOnly && activeTab !== "STOCK") {
      setActiveTab("STOCK");
    }
  }, [searchParams, isWarehouseFullAccess, isQaQcUser, isRestrictedStockOnly, activeTab]);

  const {
    inventory: localInventory,
    isLoading,
    removeLocalInventoryItem,
    refreshCloud,
  } = useInventoryLocal(user);
  const inventory = (localInventory || []) as unknown as WarehouseInventoryItem[];

  const [movements, setMovements] = useState<any[]>([]);
  const [movementPage, setMovementPage] = useState(0);
  const [totalMovements, setTotalMovements] = useState(0);
  const [pendingGrns, setPendingGrns] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [reservations, setReservations] = useState<any[]>([]);

  // Modals state
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [selectedItem, setSelectedItem] =
    useState<WarehouseInventoryItem | null>(null);
  const [itemToEdit, setItemToEdit] = useState<any>(null);

  // Confirm Modal States
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    action: () => void;
  }>({
    isOpen: false,
    title: "",
    message: "",
    action: () => {},
  });

  // Consumption State
  const [consumeStep, setConsumeStep] = useState<
    "IDLE" | "SELECT_ITEM" | "CONSUME" | "SUCCESS"
  >("IDLE");
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>("");
  const [consumeQty, setConsumeQty] = useState("1");
  const [transactionDirection, setTransactionDirection] = useState<
    "WITHDRAW" | "RETURN"
  >("WITHDRAW");
  const [recordedBy, setRecordedBy] = useState("");
  const [activeProjectBOM, setActiveProjectBOM] = useState<any[]>([]);

  // Labels State
  const [showItemLabelsModal, setShowItemLabelsModal] = useState(false);
  const [manpowerRoster, setManpowerRoster] = useState<any[]>([]);
  const [newItem, setNewItem] = useState({
    item_code: "FG - ",
    name: "",
    uom: "PCS",
    type: "FINISH_GOOD",
    dimension: "",
    spec: "",
    item_type: "MATERIAL",
    machine_category: "",
    assigned_operator: "",
    serial_number: "",
    manufacturer: "",
    bypass_multi_station: false,
  });

  const [adjustQty, setAdjustQty] = useState("");
  const [adjustReason, setAdjustReason] = useState("STOCK_TAKE");
  const [adjustName, setAdjustName] = useState("");
  const [adjustUom, setAdjustUom] = useState("");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showLabelModal, setShowLabelModal] = useState(false);
  const [selectedLabelItem, setSelectedLabelItem] = useState<any>(null);

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [showMachineBopModal, setShowMachineBopModal] = useState(false);
  const [selectedMachineForBop, setSelectedMachineForBop] = useState<any>(null);

  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>("ALL");
  const [isFilterDropdownOpen, setIsFilterDropdownOpen] = useState(false);
  const filterDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        filterDropdownRef.current &&
        !filterDropdownRef.current.contains(event.target as Node)
      ) {
        setIsFilterDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Strict Tab Guard: Engineering & Sales roles without God Mode can only access Inventory Master & Balances (STOCK)
  useEffect(() => {
    if (isRestrictedStockOnly && activeTab !== "STOCK") {
      setActiveTab("STOCK");
    }
  }, [isRestrictedStockOnly, activeTab]);

  // Handle deep-link from Engineering BOM or Sales Quotation to open Register SKU modal
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    const openRegisterParam = searchParams.get("openRegister");
    const prefillNameParam = searchParams.get("prefillName");
    const prefillTypeParam = searchParams.get("prefillType");

    if (tabParam === "STOCK" && activeTab !== "STOCK") {
      setActiveTab("STOCK");
    }

    if (openRegisterParam === "1") {
      const targetType = isSalesRestricted
        ? "FINISH_GOOD"
        : prefillTypeParam
          ? prefillTypeParam
          : isEngineeringRestricted
            ? "RAW"
            : "FINISH_GOOD";

      setNewItem((prev) => ({
        ...prev,
        type: targetType,
        name: prefillNameParam ? prefillNameParam : prev.name,
      }));
      setShowAddModal(true);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("openRegister");
      nextParams.delete("prefillName");
      nextParams.delete("prefillType");
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams, activeTab, isSalesRestricted, isEngineeringRestricted]);

  const handleScanSuccess = useCallback(
    async (val: string) => {
      try {
        let parsed: any;
        try {
          parsed = JSON.parse(val);
        } catch {
          const found = inventory.find(
            (i) =>
              i.item_code === val.trim().toUpperCase() || i.id === val.trim()
          );
          if (found) {
            parsed = { id: found.id, code: found.item_code };
          } else {
            showToast(`Unknown code: ${val.trim()}`, "error");
            return;
          }
        }

        if (parsed && (parsed.id || parsed.code)) {
          const item = inventory.find(
            (i) => i.id === parsed.id || i.item_code === parsed.code
          );
          if (item) {
            setSelectedItem(item);
            setConsumeStep("CONSUME");
            setConsumeQty(parsed.qty ? parsed.qty.toString() : "1");
            setSearchQuery("");
            setIsScannerOpen(false);
            if (parsed.po) {
              try {
                const response = await apiFetch(
                  `/api/warehouse/item-allocation-info?po_number=${encodeURIComponent(
                    parsed.po
                  )}&item_id=${item.id}`,
                  {},
                  user?.username
                );
                const data = response.data;
                if (data?.projects?.length > 0)
                  setSelectedProject(data.projects[0]);
              } catch (err) {
                console.error(err);
              }
            }
          } else {
            showToast("Item not found in inventory.", "error");
          }
        }
      } catch {
        showToast("Scan error.", "error");
      }
    },
    [inventory, showToast, user?.username]
  );

  // Core badge & active tab data fetcher (on-demand per tab)
  const fetchInventory = useCallback(async () => {
    try {
      refreshCloud();

      const tasks: Promise<void>[] = [];

      if (!isRestrictedStockOnly) {
        tasks.push(
          apiFetch("/api/warehouse/pending-incoming", {}, user?.username).then(
            (pendingData) => {
              if (pendingData.ok) {
                setPendingGrns(
                  Array.isArray(pendingData.data) ? pendingData.data : []
                );
              }
            }
          ),
          apiFetch("/api/sales/deliveries", {}, user?.username).then(
            (draftDnData) => {
              if (draftDnData.ok) {
                const allDns = Array.isArray(draftDnData.data)
                  ? draftDnData.data
                  : [];
                setDraftDeliveries(
                  allDns.filter((d: any) => d.status === "AUTHORIZED")
                );
              }
            }
          )
        );
      }

      if (activeTab === "HISTORY" || activeTab === "TERMINAL") {
        tasks.push(
          apiFetch(
            `/api/inventory/movements?limit=100&offset=${movementPage * 100}`,
            {},
            user?.username
          ).then((movData) => {
            if (movData.ok) {
              if (movData.data?.movements) {
                setMovements(movData.data.movements);
                setTotalMovements(movData.data.total || 0);
              } else if (Array.isArray(movData.data)) {
                setMovements(movData.data);
                setTotalMovements(movData.data.length);
              }
            }
          })
        );
      }

      if (activeTab === "TERMINAL") {
        tasks.push(
          apiFetch("/api/projects", {}, user?.username).then((projData) => {
            if (projData.ok) {
              setProjects(Array.isArray(projData.data) ? projData.data : []);
            }
          })
        );
      }

      if (activeTab === "RESERVATIONS") {
        tasks.push(
          apiFetch("/api/inventory/reservations", {}, user?.username).then(
            (resvData) => {
              if (resvData.ok) {
                const list = Array.isArray(resvData.data)
                  ? resvData.data
                  : Array.isArray(resvData.data?.data)
                    ? resvData.data.data
                    : [];
                setReservations(list);
              }
            }
          )
        );
      }

      await Promise.all(tasks);
      refreshScrollTrigger();
    } catch (err) {
      console.error(err);
    }
  }, [activeTab, movementPage, refreshCloud, refreshScrollTrigger, user?.username]);

  useEffect(() => {
    if (!isLoading) {
      refreshScrollTrigger();
    }
  }, [isLoading, activeTab, refreshScrollTrigger]);

  // Lazy-fetch manpower roster only when Add/Edit item modal is opened
  useEffect(() => {
    if ((showAddModal || showEditModal) && manpowerRoster.length === 0) {
      apiFetch("/api/production/manpower", {}, user?.username).then(
        (mpData) => {
          if (mpData.ok) {
            const mpList = Array.isArray(mpData.data)
              ? mpData.data
              : Array.isArray((mpData.data as any)?.data)
                ? (mpData.data as any).data
                : [];
            setManpowerRoster(mpList);
          }
        }
      );
    }
  }, [showAddModal, showEditModal, manpowerRoster.length, user?.username]);

  useEffect(() => {
    if (selectedProject) {
      apiFetch(`/api/projects/${selectedProject}`, {}, user?.username).then(
        (res) => {
          if (res.ok) setActiveProjectBOM(res.data.bom || []);
        }
      );
    } else {
      setActiveProjectBOM([]);
    }
  }, [selectedProject, user?.username]);

  const [intakeLabels, setIntakeLabels] = useState<any[]>([]);
  const [intakePoNumber, setIntakePoNumber] = useState("");
  const [intakeSupplierName, setIntakeSupplierName] = useState("");
  const [intakeGrnId, setIntakeGrnId] = useState("");
  const [intakeReceivedDate, setIntakeReceivedDate] = useState("");

  const handleOpenPoLabelFromHistory = useCallback((mov: any) => {
    setIntakeLabels([
      {
        id: mov.id || `LBL-${Date.now().toString(36).toUpperCase()}`,
        item_id: mov.item_id,
        item_code: mov.item_code,
        name: mov.item_name,
        qty: Math.abs(mov.qty || 0),
        uom: mov.uom || "PCS",
        project_id: mov.project_id,
        po_number: mov.po_number,
        supplier_name: mov.supplier_name,
        grn_id: mov.reference_id,
      },
    ]);
    setIntakePoNumber(mov.po_number || "PO-REF");
    setIntakeSupplierName(mov.supplier_name || "Partner Supplier");
    setIntakeGrnId(mov.reference_id || "-");
    setIntakeReceivedDate(mov.created_at || new Date().toISOString());
    setShowItemLabelsModal(true);
  }, []);

  const handleReturnGrn = useCallback(
    async (grnId: string) => {
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          "/api/warehouse/return-grn",
          {
            method: "POST",
            body: JSON.stringify({
              grn_id: grnId,
              recorded_by: user?.username || "SYSTEM",
            }),
          },
          user?.username
        );
        if (res.ok) {
          showToast(
            "GRN items successfully marked as returned / rejected",
            "info"
          );
          fetchInventory();
        } else {
          showToast(res.error || "Failed to return GRN", "error");
        }
      } catch (err) {
        console.error(err);
        showToast("Error returning GRN items", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [fetchInventory, showToast, user?.username]
  );

  const handleUpdateGrnQcStatus = useCallback(
    async (grnId: string, qcStatus: string) => {
      try {
        const res = await apiFetch(
          `/api/purchasing/grn/${grnId}/qc-inspect`,
          {
            method: "POST",
            body: JSON.stringify({ qc_status: qcStatus }),
          },
          user?.username
        );
        if (res.ok) {
          showToast(`GRN QC status updated to ${qcStatus}`, "success");
          fetchInventory();
        } else {
          showToast(res.error || "Failed to update GRN QC status", "error");
        }
      } catch (err) {
        console.error(err);
        showToast("Failed to update GRN QC status", "error");
      }
    },
    [fetchInventory, showToast, user?.username]
  );

  const handleIntakeGrn = useCallback(
    async (grnId: string) => {
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          "/api/warehouse/intake-grn",
          {
            method: "POST",
            body: JSON.stringify({
              grn_id: grnId,
              recorded_by: user?.username || "SYSTEM",
            }),
          },
          user?.username
        );
        if (res.ok) {
          const data = res.data;
          showToast("GRN items successfully intaken into inventory!", "success");
          fetchInventory();
          if (data.labels && data.labels.length > 0) {
            setIntakeLabels(data.labels);
            setIntakePoNumber(data.po_number || "");
            setIntakeSupplierName(data.supplier_name || "");
            setIntakeGrnId(data.grn_id || grnId);
            setIntakeReceivedDate(
              data.received_date || new Date().toISOString()
            );
            setShowItemLabelsModal(true);
          }
        } else {
          showToast(res.error || "Failed to intake GRN", "error");
        }
      } catch (err) {
        console.error(err);
        showToast("Error processing intake", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [fetchInventory, showToast, user?.username]
  );

  const handleAllocateReservation = useCallback(
    async (reservationId: string) => {
      setIsSubmitting(true);
      try {
        const res = await apiFetch(
          `/api/warehouse/reservations/${reservationId}/allocate`,
          {
            method: "POST",
            body: JSON.stringify({
              recorded_by: user?.username || "WAREHOUSE_STAFF",
            }),
          },
          user?.username
        );
        if (res.ok && res.data?.ok) {
          showToast(
            res.data.message || "Free stock allocated to project reservation!",
            "success"
          );
          fetchInventory();
        } else {
          showToast(
            res.error || res.data?.error || "Failed to allocate free stock",
            "error"
          );
        }
      } catch (err: any) {
        showToast(err.message || "Error allocating reservation", "error");
      } finally {
        setIsSubmitting(false);
      }
    },
    [fetchInventory, showToast, user?.username]
  );

  useEffect(() => {
    fetchInventory();
  }, [fetchInventory]);

  useEffect(() => {
    if (user?.username) setRecordedBy(user.username);
  }, [user]);

  const [isUploadingDn, setIsUploadingDn] = useState(false);

  const handleUploadDispatch = async (submittedPin: string) => {
    if (!selectedDn) return showToast("Select a delivery note first", "error");
    if (!isValidDailyAuthKey(user?.username, submittedPin)) {
      showToast("Validation Failed: Invalid Authorization PIN.", "error");
      return;
    }
    setIsUploadingDn(true);
    try {
      const digitalSignature = `Digitally Authorized for Dispatch by ${
        user?.name || user?.username
      } (${user?.role}) on ${new Date().toISOString()}`;

      const res = await apiFetch(
        `/api/sales/deliveries/${selectedDn.id}/upload-dispatch`,
        {
          method: "POST",
          body: JSON.stringify({ file_url: digitalSignature }),
        },
        user?.username
      );

      if (res.ok) {
        showToast(
          "Dispatch confirmed. Digital authorization complete.",
          "success"
        );
        setShowUploadDnModal(false);
        setSelectedDn(null);
        fetchInventory();
      } else {
        showToast(res.error || "Failed", "error");
      }
    } catch {
      showToast("Error processing digital authorization", "error");
    } finally {
      setIsUploadingDn(false);
    }
  };

  const handleConsume = async () => {
    if (!selectedItem || !consumeQty) return;
    setIsSubmitting(true);
    try {
      const qtyNum = Number(consumeQty);
      const actorName = recordedBy || user?.username || "WAREHOUSE_STAFF";
      const commandId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `WH-CMD-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      let res: any;
      if (selectedProject) {
        if (transactionDirection === "RETURN") {
          res = await apiFetch(
            "/api/warehouse/project-material-returns",
            {
              method: "POST",
              body: JSON.stringify({
                project_id: selectedProject,
                terminal_id: "WH-TERM-MAIN",
                command_id: commandId,
                item_id: selectedItem.id,
                qty: qtyNum,
                uom: selectedItem.uom || "PCS",
                notes: `Terminal Return by ${actorName}`,
              }),
            },
            user?.username
          );
        } else {
          res = await apiFetch(
            "/api/warehouse/project-material-issues",
            {
              method: "POST",
              body: JSON.stringify({
                project_id: selectedProject,
                terminal_id: "WH-TERM-MAIN",
                command_id: commandId,
                lines: [
                  {
                    item_id: selectedItem.id,
                    qty: qtyNum,
                    uom: selectedItem.uom || "PCS",
                  },
                ],
                notes: `Terminal Physical Handoff by ${actorName}`,
              }),
            },
            user?.username
          );
        }
      } else {
        const endpoint =
          transactionDirection === "RETURN"
            ? "/api/inventory/return"
            : "/api/inventory/consume";
        res = await apiFetch(
          endpoint,
          {
            method: "POST",
            body: JSON.stringify({
              item_id: selectedItem.id,
              qty: qtyNum,
              project_id: null,
              recorded_by: actorName,
            }),
          },
          user?.username
        );
      }

      if (res.ok) {
        setConsumeStep("SUCCESS");
        fetchInventory();
        if (selectedProject) {
          apiFetch(`/api/projects/${selectedProject}`, {}, user?.username).then(
            (projRes) => {
              if (projRes.ok) setActiveProjectBOM(projRes.data.bom || []);
            }
          );
        }
        showToast(
          selectedProject
            ? transactionDirection === "RETURN"
              ? "Material returned from Shop Floor Ledger to Warehouse stock"
              : "Physical handoff confirmed — Material credited to Shop Floor Ready Ledger"
            : `Item ${
                transactionDirection === "RETURN" ? "returned" : "consumed"
              } successfully`,
          "success"
        );
      } else {
        showToast(
          res.error ||
            res.data?.error ||
            `Failed to ${
              transactionDirection === "RETURN" ? "return" : "issue"
            } item. Check stock / QA status / BOM quota.`,
          "error"
        );
      }
    } catch (err) {
      console.error(err);
      showToast(
        `Error ${
          transactionDirection === "RETURN" ? "returning" : "issuing"
        } item`,
        "error"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && consumeStep === "SUCCESS") {
        setConsumeStep("IDLE");
        setSelectedItem(null);
        setConsumeQty("1");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [consumeStep]);

  const handleDeleteItem = useCallback(
    (id: string, itemCode: string) => {
      setConfirmModal({
        isOpen: true,
        title: `Delete SKU: ${itemCode}?`,
        message: `Are you sure you want to permanently delete item ${itemCode} from the master inventory? This action cannot be undone.`,
        action: async () => {
          try {
            const res = await apiFetch(
              `/api/items/${id}`,
              { method: "DELETE" },
              user?.username
            );
            if (res.ok || res.status === 404) {
              await removeLocalInventoryItem(id);
              showToast(
                res.status === 404
                  ? `Removed stale item ${itemCode} from local cache`
                  : `Item ${itemCode} deleted successfully`,
                "success",
              );
              fetchInventory();
            } else {
              showToast(res.error || "Failed to delete item", "error");
            }
          } catch (err) {
            console.error(err);
            showToast("Error deleting item", "error");
          }
          setConfirmModal((prev) => ({ ...prev, isOpen: false }));
        },
      });
    },
    [fetchInventory, removeLocalInventoryItem, showToast, user?.username]
  );

  const handleOpenEditItem = useCallback((item: WarehouseInventoryItem) => {
    setItemToEdit({
      ...item,
      bypass_multi_station:
        item.bypass_multi_station === 1 || item.bypass_multi_station === true,
    });
    setShowEditModal(true);
  }, []);

  const handleOpenBopModal = useCallback((item: WarehouseInventoryItem) => {
    setSelectedMachineForBop(item);
    setShowMachineBopModal(true);
  }, []);

  const handleOpenLabelModal = useCallback((item: WarehouseInventoryItem) => {
    setSelectedLabelItem(item);
    setShowLabelModal(true);
  }, []);

  const handleOpenAdjustModal = useCallback((item: WarehouseInventoryItem) => {
    setSelectedItem(item);
    setAdjustQty((item.free_stock ?? 0).toString());
    setAdjustName(item.name || "");
    setAdjustUom(item.uom || "");
    setAdjustReason("STOCK_TAKE");
    setShowAdjustModal(true);
  }, []);

  const handleUpdateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemToEdit) return;
    setIsSubmitting(true);
    try {
      const price =
        typeof itemToEdit.unit_price === "string"
          ? parseCurrency(itemToEdit.unit_price)
          : itemToEdit.unit_price;

      const payload = {
        ...itemToEdit,
        unit_price: price || 0,
        bypass_multi_station: itemToEdit.bypass_multi_station ? 1 : 0,
      };

      const res = await apiFetch(
        `/api/items/${itemToEdit.id}`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
        user?.username
      );

      if (res.ok) {
        showToast(
          `Item ${itemToEdit.item_code} updated successfully`,
          "success"
        );
        setShowEditModal(false);
        setItemToEdit(null);
        fetchInventory();
      } else {
        showToast(res.error || "Failed to update item", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error updating item", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddItem = async (e?: React.FormEvent | any) => {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    const itemToSubmit =
      e && typeof e === "object" && e.item_code ? e : newItem;

    if (!itemToSubmit.item_code || !itemToSubmit.name || !itemToSubmit.uom) {
      showToast(
        "SKU Code, Item Name, and Unit of Measure (UOM) are required",
        "error"
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const bypass_reason = itemToSubmit.bypass_reason;
      const defaultCategory =
        itemToSubmit.type === "FINISH_GOOD" || itemToSubmit.type === "FINISHED"
          ? "Paving & Precast"
          : "General";

      const payload = {
        ...itemToSubmit,
        unit_price: 0,
        selling_price: 0,
        category: defaultCategory,
      };
      delete payload.bypass_reason;

      const res = await apiFetch(
        "/api/items",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
        user?.username
      );

      if (res.ok) {
        const assignedCode = (res.data as any)?.item_code || payload.item_code;
        showToast(`Item ${assignedCode} added successfully`, "success");
        setShowAddModal(false);
        setNewItem({
          item_code: "",
          name: "",
          uom: "PCS",
          type: "FINISH_GOOD",
          dimension: "",
          spec: "",
          item_type: "MATERIAL",
          machine_category: "",
          assigned_operator: "",
          serial_number: "",
          manufacturer: "",
          bypass_multi_station: false,
        });

        if (
          payload.type === "MACHINE" &&
          payload.bypass_multi_station &&
          bypass_reason
        ) {
          apiFetch("/api/production-logger/logs", {
            method: "POST",
            body: JSON.stringify({
              log_type: "BYPASS_AUDIT",
              machine_id: (res.data as any)?.id || (res as any).id,
              details: {
                action: "MACHINE_REGISTERED_WITH_BYPASS",
                reason: bypass_reason,
              },
              user_id: user?.username,
              user_role: "SUPERVISOR",
            }),
          });
        }

        fetchInventory();
      } else {
        showToast(res.error || "Failed to add item", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error adding item", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;
    setIsSubmitting(true);
    try {
      const res = await apiFetch(
        "/api/inventory/adjust-v2",
        {
          method: "POST",
          body: JSON.stringify({
            item_id: selectedItem.id,
            new_free_stock: Number(adjustQty),
            reason: adjustReason,
            username: user?.username || "Warehouse Staff",
            item_name: adjustName || undefined,
            uom: adjustUom || undefined,
          }),
        },
        user?.username
      );
      if (res.ok) {
        showToast("Stock & master data updated successfully", "success");
        setShowAdjustModal(false);
        setAdjustQty("");
        setAdjustReason("STOCK_TAKE");
        setAdjustName("");
        setAdjustUom("");
        setSelectedItem(null);
        fetchInventory();
      } else {
        showToast(res.error || "Failed to adjust stock", "error");
      }
    } catch (err) {
      console.error(err);
      showToast("Error adjusting stock", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Single-pass O(N) computation for all inventory category counts & stock alerts
  const inventoryStats = useMemo(() => {
    let fgCount = 0;
    let mcCount = 0;
    let rawCount = 0;
    let consumableCount = 0;
    let sparepartCount = 0;
    let toolCount = 0;
    let lowStockCount = 0;
    let zeroStockCount = 0;

    for (let idx = 0; idx < inventory.length; idx++) {
      const i = inventory[idx];
      const code = (i.item_code || "").toUpperCase();
      const cat = (i.category || "").toUpperCase();
      const isFg =
        i.type === "FINISH_GOOD" ||
        i.type === "FINISHED" ||
        code.startsWith("FG - ") ||
        code.startsWith("FG-");
      const isMc =
        i.type === "MACHINE" ||
        i.item_type === "MACHINE" ||
        Boolean(i.machine_category) ||
        code.startsWith("MC - ") ||
        code.startsWith("MC-") ||
        cat.includes("MACHIN");
      const isConsumable =
        i.type === "CONSUMABLE" ||
        cat === "CONSUMABLE" ||
        code.startsWith("CS - ") ||
        code.startsWith("CS-");
      const isSparepart =
        i.type === "SPAREPART" ||
        cat === "SPAREPART" ||
        code.startsWith("SP - ") ||
        code.startsWith("SP-");
      const isTool =
        i.type === "TOOL" ||
        cat === "TOOL" ||
        code.startsWith("TL - ") ||
        code.startsWith("TL-");
      const isRaw =
        !isFg &&
        !isMc &&
        !isConsumable &&
        !isSparepart &&
        !isTool &&
        (i.type === "RAW" ||
          cat === "RAW" ||
          code.startsWith("RW - ") ||
          code.startsWith("RW-") ||
          code.startsWith("RM - ") ||
          code.startsWith("RM-"));

      if (isFg) fgCount++;
      if (isMc) mcCount++;
      if (isRaw) rawCount++;
      if (isConsumable) consumableCount++;
      if (isSparepart) sparepartCount++;
      if (isTool) toolCount++;

      if (!isMc) {
        const free = i.free_stock ?? 0;
        if (free < 5) lowStockCount++;
        if (free === 0) zeroStockCount++;
      }
    }

    return {
      fgCount,
      mcCount,
      rawCount,
      consumableCount,
      sparepartCount,
      toolCount,
      lowStockCount,
      zeroStockCount,
    };
  }, [inventory]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const filteredInventory = useMemo(() => {
    const query = deferredSearchQuery.toLowerCase().trim();
    return inventory.filter((item) => {
      const matchesQuery =
        !query ||
        (item.item_code && item.item_code.toLowerCase().includes(query)) ||
        (item.name && item.name.toLowerCase().includes(query)) ||
        (item.spec && item.spec.toLowerCase().includes(query)) ||
        (item.dimension && item.dimension.toLowerCase().includes(query)) ||
        (item.machine_category &&
          item.machine_category.toLowerCase().includes(query));

      if (!matchesQuery) return false;
      if (selectedTypeFilter === "ALL") return true;

      const code = (item.item_code || "").toUpperCase();
      const cat = (item.category || "").toUpperCase();
      if (selectedTypeFilter === "MACHINE") {
        return (
          item.type === "MACHINE" ||
          item.item_type === "MACHINE" ||
          Boolean(item.machine_category) ||
          code.startsWith("MC - ") ||
          code.startsWith("MC-") ||
          cat.includes("MACHIN")
        );
      }
      if (selectedTypeFilter === "FINISH_GOOD") {
        return (
          item.type === "FINISH_GOOD" ||
          item.type === "FINISHED" ||
          code.startsWith("FG - ") ||
          code.startsWith("FG-")
        );
      }
      if (selectedTypeFilter === "CONSUMABLE") {
        return (
          item.type === "CONSUMABLE" ||
          cat === "CONSUMABLE" ||
          code.startsWith("CS - ") ||
          code.startsWith("CS-")
        );
      }
      if (selectedTypeFilter === "SPAREPART") {
        return (
          item.type === "SPAREPART" ||
          cat === "SPAREPART" ||
          code.startsWith("SP - ") ||
          code.startsWith("SP-")
        );
      }
      if (selectedTypeFilter === "TOOL") {
        return (
          item.type === "TOOL" ||
          cat === "TOOL" ||
          code.startsWith("TL - ") ||
          code.startsWith("TL-")
        );
      }
      if (selectedTypeFilter === "RAW") {
        return (
          (item.type === "RAW" ||
            cat === "RAW" ||
            code.startsWith("RW - ") ||
            code.startsWith("RW-") ||
            code.startsWith("RM - ") ||
            code.startsWith("RM-")) &&
          !code.startsWith("CS") &&
          !code.startsWith("SP") &&
          !code.startsWith("TL")
        );
      }
      return item.type === selectedTypeFilter || cat === selectedTypeFilter;
    });
  }, [inventory, deferredSearchQuery, selectedTypeFilter]);

  return (
    <div className="space-y-5 pb-20 animate-in fade-in duration-300">
      <PageHeader
        title={
          isRestrictedStockOnly
            ? "Inventory Balances"
            : "Warehouse & Inventory"
        }
        subtitle="Stock balances, physical opname & movement ledger"
        icon={<Package className="w-5 h-5" />}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="icon-sm"
              variant="secondary"
              onClick={fetchInventory}
              title="Refresh Inventory"
            >
              <RefreshCw className={cn("w-3.5 h-3.5", isLoading && "animate-spin")} />
            </Button>
            <Button
              size="xs"
              disabled={!user}
              onClick={() => {
                if (isSalesRestricted) {
                  setNewItem((prev) => ({ ...prev, type: "FINISH_GOOD" }));
                } else if (isEngineeringRestricted) {
                  setNewItem((prev) => ({ ...prev, type: "RAW" }));
                }
                setShowAddModal(true);
              }}
              leftIcon={<Plus className="w-3.5 h-3.5" />}
            >
              Register SKU
            </Button>
          </div>
        }
      />

      {/* Top Navigation & Contextual Stock Controls */}
      {(() => {
        const visibleTabs = [
          { id: "STOCK" as const, label: "STOCK MASTER", count: 0 },
          { id: "STO" as const, label: "STOCK OPNAME", count: 0 },
          { id: "PENDING" as const, label: "RECEIVING", count: pendingGrns.length },
          { id: "TERMINAL" as const, label: "TERMINAL", count: draftDeliveries.length },
          { id: "HISTORY" as const, label: "MOVEMENTS", count: 0 },
          { id: "RESERVATIONS" as const, label: "ALLOCATIONS", count: 0 },
        ].filter((tab) => (isWarehouseFullAccess ? true : tab.id === "STOCK"));

        return (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {visibleTabs.length > 1 ? (
              <div className="inline-flex items-center gap-1 p-1 bg-stone-100 border border-stone-200/80 rounded-xl w-fit max-w-full overflow-x-auto scrollbar-hide">
                {visibleTabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => startTransition(() => setActiveTab(tab.id))}
                      className={cn(
                        "px-3.5 py-1.5 text-xs font-bold uppercase tracking-wider rounded-lg transition-[transform,opacity,background-color,color,box-shadow] cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0",
                        isActive
                          ? "bg-white text-stone-900 shadow-2xs"
                          : "text-stone-600 hover:text-stone-900"
                      )}
                    >
                      <span>{tab.label}</span>
                      {tab.count > 0 && (
                        <span
                          className={cn(
                            "font-mono tabular-nums text-[11px]",
                            tab.id === "PENDING"
                              ? "text-emerald-700 font-bold"
                              : "text-amber-700 font-bold"
                          )}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs font-medium text-stone-500 font-mono tabular-nums">
                {filteredInventory.length} of {inventory.length} SKUs shown
              </div>
            )}

            {activeTab === "STOCK" && (
              <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                <div className="relative shrink-0" ref={filterDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setIsFilterDropdownOpen((prev) => !prev)}
                    className={cn(
                      "h-8 flex items-center gap-1.5 bg-white px-3 border rounded-lg shrink-0 transition-all text-xs font-semibold cursor-pointer whitespace-nowrap",
                      isFilterDropdownOpen
                        ? "border-stone-900 text-stone-900 ring-2 ring-stone-900/5"
                        : "border-stone-200 hover:border-stone-300 text-stone-700"
                    )}
                  >
                    <Filter className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                    <span className="truncate max-w-[130px] sm:max-w-none">
                      {ASSET_FILTER_OPTIONS.find(
                        (o) => o.id === selectedTypeFilter
                      )?.label || "All Items"}
                    </span>
                    <ChevronDown
                      className={cn(
                        "w-3.5 h-3.5 text-stone-400 transition-transform duration-200 shrink-0",
                        isFilterDropdownOpen && "rotate-180 text-stone-900"
                      )}
                    />
                  </button>

                  {isFilterDropdownOpen && (
                    <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 w-52 bg-white border border-stone-200 rounded-xl shadow-xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-3.5 py-1.5 text-[10px] font-bold text-stone-400 uppercase tracking-widest border-b border-stone-100 mb-1">
                        Category
                      </div>
                      {ASSET_FILTER_OPTIONS.map((opt) => {
                        const isSelected = selectedTypeFilter === opt.id;
                        const Icon = opt.icon;
                        const count =
                          opt.id === "ALL"
                            ? inventory.length
                            : opt.id === "FINISH_GOOD"
                              ? inventoryStats.fgCount
                              : opt.id === "MACHINE"
                                ? inventoryStats.mcCount
                                : opt.id === "RAW"
                                  ? inventoryStats.rawCount
                                  : opt.id === "CONSUMABLE"
                                    ? inventoryStats.consumableCount
                                    : opt.id === "SPAREPART"
                                      ? inventoryStats.sparepartCount
                                      : opt.id === "TOOL"
                                        ? inventoryStats.toolCount
                                        : 0;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              startTransition(() => setSelectedTypeFilter(opt.id));
                              setIsFilterDropdownOpen(false);
                            }}
                            className={cn(
                              "w-full px-3.5 py-2 text-left text-xs flex items-center justify-between transition-colors cursor-pointer",
                              isSelected
                                ? "bg-emerald-50 text-emerald-900 font-bold"
                                : "text-stone-700 hover:bg-stone-100 font-medium"
                            )}
                          >
                            <span className="flex items-center gap-2.5">
                              <Icon
                                className={cn(
                                  "w-3.5 h-3.5",
                                  isSelected ? "text-emerald-700" : "text-stone-400"
                                )}
                              />
                              <span>{opt.label}</span>
                            </span>
                            <span className="flex items-center gap-1.5">
                              <span
                                className={cn(
                                  "px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums",
                                  isSelected
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-stone-100 text-stone-600"
                                )}
                              >
                                {count}
                              </span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex-1 sm:flex-initial sm:w-52 min-w-0">
                  <Input
                    type="text"
                    placeholder="Search SKU or item..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    leftIcon={<Search className="w-3.5 h-3.5" />}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Active Workspace View */}
      {activeTab === "STO" ? (
        <div className="cv-tab-panel">
          <WarehouseStoTab
            inventory={inventory}
            user={user}
            onRefreshInventory={fetchInventory}
          />
        </div>
      ) : (
        <div className="cv-tab-panel bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-2xs">
          {activeTab === "STOCK" ? (
            <WarehouseStockTable
              isLoading={isLoading}
              items={filteredInventory}
              user={user}
              onOpenBopModal={handleOpenBopModal}
              onOpenLabelModal={handleOpenLabelModal}
              onOpenAdjustModal={handleOpenAdjustModal}
              onOpenEditModal={handleOpenEditItem}
              onDeleteItem={handleDeleteItem}
            />
          ) : activeTab === "HISTORY" ? (
            <WarehouseHistoryTab
              movements={movements}
              movementPage={movementPage}
              totalMovements={totalMovements}
              setMovementPage={setMovementPage}
              setSelectedLabelItem={setSelectedLabelItem}
              setShowLabelModal={setShowLabelModal}
              onOpenPoLabel={handleOpenPoLabelFromHistory}
            />
          ) : activeTab === "TERMINAL" ? (
            <WarehouseTerminalTab
              terminalMenu={terminalMenu}
              setTerminalMenu={setTerminalMenu}
              consumeStep={consumeStep}
              setConsumeStep={setConsumeStep}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              handleScanSuccess={handleScanSuccess}
              setIsScannerOpen={setIsScannerOpen}
              selectedItem={selectedItem}
              setSelectedItem={setSelectedItem}
              consumeQty={consumeQty}
              setConsumeQty={setConsumeQty}
              recordedBy={recordedBy}
              setRecordedBy={setRecordedBy}
              transactionDirection={transactionDirection}
              setTransactionDirection={setTransactionDirection}
              projects={projects}
              selectedProject={selectedProject}
              setSelectedProject={setSelectedProject}
              activeProjectBOM={activeProjectBOM}
              isSubmitting={isSubmitting}
              handleConsume={handleConsume}
              draftDeliveries={draftDeliveries}
              setSelectedDn={setSelectedDn}
              setShowUploadDnModal={setShowUploadDnModal}
              setConfirmModal={setConfirmModal}
              movements={movements}
              inventory={inventory}
            />
          ) : activeTab === "RESERVATIONS" ? (
            <WarehouseReservationsTab
              reservations={reservations}
              onAllocateReservation={handleAllocateReservation}
            />
          ) : activeTab === "PENDING" ? (
            <WarehousePendingGrnTab
              pendingGrns={pendingGrns}
              handleReturnGrn={handleReturnGrn}
              handleIntakeGrn={handleIntakeGrn}
              canInspectQc={
                hasGodMode(user) || hasPermission(user, Action.INSPECT_QC)
              }
              canCommitIntake={
                hasGodMode(user) ||
                hasPermission(user, Action.RECEIVE_PO) ||
                hasPermission(user, Action.WAREHOUSE_ACTION)
              }
              onUpdateQcStatus={handleUpdateGrnQcStatus}
            />
          ) : null}
        </div>
      )}

      {/* PO Intake Labels Modal */}
      <WarehouseIntakeLabelsModal
        isOpen={showItemLabelsModal}
        onClose={() => setShowItemLabelsModal(false)}
        intakeLabels={intakeLabels}
        intakePoNumber={intakePoNumber}
        intakeSupplierName={intakeSupplierName}
        intakeGrnId={intakeGrnId}
        intakeReceivedDate={intakeReceivedDate}
      />

      {/* Register Item Modal */}
      <AddItemModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        newItem={newItem}
        setNewItem={setNewItem}
        onSubmit={handleAddItem}
        isSubmitting={isSubmitting}
        existingItems={inventory}
        manpowerRoster={manpowerRoster}
        user={user}
      />

      {/* Edit Item Modal */}
      <EditItemModal
        isOpen={showEditModal && !!itemToEdit}
        onClose={() => {
          setShowEditModal(false);
          setItemToEdit(null);
        }}
        editItem={itemToEdit}
        setEditItem={setItemToEdit}
        onSubmit={handleUpdateItem}
        isSubmitting={isSubmitting}
        existingItems={inventory}
        manpowerRoster={manpowerRoster}
        user={user}
      />

      {/* Stock Adjustment Modal */}
      <StockAdjustModal
        isOpen={showAdjustModal}
        onClose={() => {
          setShowAdjustModal(false);
          setSelectedItem(null);
        }}
        selectedItem={selectedItem}
        adjustName={adjustName}
        setAdjustName={setAdjustName}
        adjustUom={adjustUom}
        setAdjustUom={setAdjustUom}
        adjustQty={adjustQty}
        setAdjustQty={setAdjustQty}
        adjustReason={adjustReason}
        setAdjustReason={setAdjustReason}
        onSubmit={handleAdjustStock}
        isSubmitting={isSubmitting}
      />

      {/* Item QR Label Modal */}
      <WarehouseLabelModal
        isOpen={showLabelModal}
        onClose={() => setShowLabelModal(false)}
        selectedLabelItem={selectedLabelItem}
      />

      {/* Machine BOP Integration Modal */}
      <MachineBopModal
        isOpen={showMachineBopModal}
        onClose={() => setShowMachineBopModal(false)}
        machine={selectedMachineForBop}
        onSuccess={refreshCloud}
      />

      {/* Upload DN Modal */}
      <AuthorizeDocModal
        isOpen={showUploadDnModal && !!selectedDn}
        onClose={() => setShowUploadDnModal(false)}
        docType="Dispatch Logistics Note"
        subtitle="Terminal OPS Dispatch Validation"
        docNumber={selectedDn?.dn_number || ""}
        partnerName={selectedDn?.customer_name}
        projectName={selectedDn?.project_name || "Non-Project"}
        isSubmitting={isUploadingDn}
        onAuthorize={handleUploadDispatch}
      />

      {/* ConfirmModal rendering */}
      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.action}
        onCancel={() =>
          setConfirmModal((prev) => ({ ...prev, isOpen: false }))
        }
      />

      {isScannerOpen && (
        <Suspense fallback={<Loader fullScreen text="Loading Scanner..." />}>
          <ScannerModal
            isOpen={isScannerOpen}
            onScan={handleScanSuccess}
            onClose={() => setIsScannerOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
