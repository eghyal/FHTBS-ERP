import React, { useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Waves, ClipboardList, Plus } from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useLanguage } from "@/shared/contexts/LanguageContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { useSmoothScroll } from "@/shared/contexts/SmoothScrollContext";
import { PageHeader } from "@/shared/components/PageHeader";
import { Button } from "@/shared/ui/Button";
import { SegmentedTabs } from "@/shared/ui/Tabs";
import { ProcurementPlanWorkspace } from "@/features/procurement/components/ProcurementPlanWorkspace";
import { PrRegistryTab } from "@/features/procurement/components/PrRegistryTab";
import { PoDocumentModal } from "@/features/procurement/components/PoDocumentModal";
import { generatePDF } from "@/services/pdfExportService";

type ProcurementPlanTab = "waves" | "pr-registry";

export default function ProcurementPlan() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { showToast } = useToast();
  const { refreshScrollTrigger } = useSmoothScroll();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialProjectId = searchParams.get("project_id");
  const activeTab: ProcurementPlanTab =
    searchParams.get("tab") === "pr-registry" ? "pr-registry" : "waves";

  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [prRegistryCount, setPrRegistryCount] = useState<number | null>(null);
  const [openSupPrSignal, setOpenSupPrSignal] = useState(0);
  const [selectedPoDetails, setSelectedPoDetails] = useState<any>(null);
  const [showPoDocModal, setShowPoDocModal] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const poDocRef = useRef<HTMLDivElement>(null);

  const setActiveTab = useCallback(
    (nextTab: ProcurementPlanTab, projectId?: string | null) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "waves") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }
      if (projectId) {
        next.set("project_id", projectId);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const fetchSuppliers = useCallback(async () => {
    try {
      const res = await apiFetch("/api/suppliers", {}, user?.username);
      if (res.ok && Array.isArray(res.data)) {
        setSuppliers(res.data);
      }
    } catch (err) {
      console.error("Failed to fetch suppliers for Procurement Plan:", err);
    }
  }, [user?.username]);

  useEffect(() => {
    fetchSuppliers();
  }, [fetchSuppliers]);

  useEffect(() => {
    refreshScrollTrigger();
  }, [activeTab, suppliers.length, prRegistryCount, refreshScrollTrigger]);

  const fetchPoDetails = useCallback(
    async (poId: string) => {
      try {
        const res = await apiFetch(
          `/api/purchasing/po/${poId}`,
          {},
          user?.username,
        );
        if (!res.ok || !res.data?.items) {
          throw new Error(res.error || "Failed to fetch PO details");
        }
        setSelectedPoDetails(res.data);
        setShowPoDocModal(true);
      } catch (err) {
        console.error(err);
        showToast("Failed to load PO document details", "error");
      }
    },
    [showToast, user?.username],
  );

  const exportPoPdf = async () => {
    if (!poDocRef.current || !selectedPoDetails) return;
    setIsExportingPdf(true);
    try {
      await generatePDF(
        poDocRef.current,
        `${selectedPoDetails.po_number || "PO"}.pdf`,
      );
      showToast("PO document exported to PDF (A4)", "success");
    } catch (err) {
      console.error(err);
      showToast("Failed to export PO PDF", "error");
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleTriggerNewSupplementaryPr = useCallback(() => {
    if (activeTab !== "pr-registry") {
      setActiveTab("pr-registry");
    }
    setOpenSupPrSignal((n) => n + 1);
  }, [activeTab, setActiveTab]);

  return (
    <div className="space-y-4 pb-16 animate-in fade-in duration-300">
      <PageHeader
        title="PROCUREMENT PLAN"
        subtitle="Plan material order dates, align schedules with Production Plan, and issue Master PRs"
        icon={<Waves className="w-5 h-5" />}
        actions={
          activeTab === "pr-registry" ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleTriggerNewSupplementaryPr}
              leftIcon={<Plus className="w-4 h-4" />}
            >
              New Supplementary PR
            </Button>
          ) : undefined
        }
      />

      {/* Standard ERP Segmented Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          activeId={activeTab}
          onChange={(nextTab: ProcurementPlanTab) => setActiveTab(nextTab)}
          items={[
            {
              id: "waves",
              label: "WAVE PLANNER",
              icon: <Waves />,
            },
            {
              id: "pr-registry",
              label: "PR REGISTRY",
              icon: <ClipboardList />,
              count: prRegistryCount !== null ? prRegistryCount : undefined,
            },
          ]}
        />
      </div>

      {activeTab === "pr-registry" ? (
        <PrRegistryTab
          onSelectProjectPlan={(projectId) => setActiveTab("waves", projectId)}
          openCreateModalSignal={openSupPrSignal}
          onPrCountChange={setPrRegistryCount}
        />
      ) : (
        <ProcurementPlanWorkspace
          initialProjectId={initialProjectId}
          suppliers={suppliers}
          onRefreshProcurementData={fetchSuppliers}
          onOpenPoDetails={fetchPoDetails}
        />
      )}

      <PoDocumentModal
        isOpen={showPoDocModal && selectedPoDetails !== null}
        onClose={() => setShowPoDocModal(false)}
        selectedPoDetails={selectedPoDetails}
        poDocRef={poDocRef}
        isSubmitting={isExportingPdf}
        exportPoPdf={exportPoPdf}
        language={language}
      />
    </div>
  );
}
