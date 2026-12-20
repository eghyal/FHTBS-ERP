import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { PageHeader } from "@/shared/components/PageHeader";
import { BopEngineeringEditor } from "@/features/production/components/BopEditor";
import { useAutoSave } from "@/hooks/useAutoSave";
import { apiFetch } from "@/utils/api";
import { Select } from "@/shared/ui/Select";
import { Button } from "@/shared/ui/Button";
import { Modal } from "@/shared/ui/Modal";
import { Printer, GitFork, Layers, AlertTriangle, RefreshCw } from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";

export default function BopEngineeringPage() {
  const { user } = useAuth();
  const { id: paramProjectId } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const queryProjectId =
    searchParams.get("project") ||
    searchParams.get("project_id") ||
    paramProjectId ||
    "";

  const [projects, setProjects] = useState<any[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  const [showPrintModal, setShowPrintModal] = useState(false);

  // Unsaved-changes guard when switching manufacturing projects
  const [hasUnsavedBopChanges, setHasUnsavedBopChanges] = useState(false);
  const [pendingProjectSwitchId, setPendingProjectSwitchId] = useState<
    string | null
  >(null);

  const { data: selectedProject, setData: setSelectedProject } =
    useAutoSave<string>("engineering_bop_selected_project", queryProjectId);

  useEffect(() => {
    if (queryProjectId && queryProjectId !== selectedProject) {
      setSelectedProject(queryProjectId);
    }
  }, [queryProjectId, selectedProject, setSelectedProject]);

  const fetchProjects = useCallback(async () => {
    try {
      setIsLoadingProjects(true);
      const res = await apiFetch("/api/projects", {}, user?.username);
      if (res.ok && Array.isArray(res.data)) {
        const nonMfgIds = ["CONSUMABLE", "TRANSPORTATION", "OTHERS", "GENERAL"];
        const isNonMfg = (p: any) => {
          if (!p) return true;
          if (nonMfgIds.includes(p.id)) return true;
          const name = (p.name || "").toLowerCase();
          const spk = (p.spk_number || "").toLowerCase();
          return (
            name.includes("consumable") ||
            name.includes("transportation") ||
            name.includes("other procurement") ||
            name.includes("general procurement") ||
            name.includes("konsumabel") ||
            name.includes("transportasi") ||
            spk.includes("consumable") ||
            spk.includes("transport")
          );
        };

        const mfgProjects = res.data.filter((p: any) => !isNonMfg(p));
        setProjects(mfgProjects);
        if (queryProjectId) {
          setSelectedProject(queryProjectId);
        } else if (!selectedProject && mfgProjects.length > 0) {
          const firstProj =
            mfgProjects.find((p: any) => p.status !== "COMPLETED") ||
            mfgProjects[0];
          setSelectedProject(firstProj?.id || "");
        }
      }
    } catch (err) {
      console.error("Failed to load projects", err);
    } finally {
      setIsLoadingProjects(false);
    }
  }, [queryProjectId, selectedProject, setSelectedProject, user?.username]);

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  const currentProject = useMemo(() => {
    return projects.find((p) => p.id === selectedProject) || null;
  }, [projects, selectedProject]);

  const handleProjectSelectChange = (nextProjectId: string) => {
    if (nextProjectId === selectedProject) return;
    if (hasUnsavedBopChanges) {
      setPendingProjectSwitchId(nextProjectId);
      return;
    }
    setSelectedProject(nextProjectId);
  };

  const handleConfirmDiscardAndSwitch = () => {
    if (pendingProjectSwitchId !== null) {
      setHasUnsavedBopChanges(false);
      setSelectedProject(pendingProjectSwitchId);
    }
    setPendingProjectSwitchId(null);
  };

  return (
    <div className="space-y-5 pb-20">
      <PageHeader
        title="BILL OF PROCESS"
        subtitle="Process route, CPM critical path & workstation declaration"
        icon={<GitFork className="w-5 h-5" />}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              onClick={fetchProjects}
              variant="secondary"
              size="sm"
              isLoading={isLoadingProjects}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            >
              Refresh
            </Button>
            {selectedProject && (
              <Button
                onClick={() => setShowPrintModal(true)}
                variant="primary"
                size="sm"
                leftIcon={<Printer className="w-3.5 h-3.5" />}
              >
                Export PDF
              </Button>
            )}
          </div>
        }
      />

      {/* Project Selector Box */}
      <div className="bg-white dark:bg-stone-900 rounded-2xl p-4 sm:p-5 border border-stone-200/80 dark:border-stone-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-stone-900 dark:text-stone-100">
                MANUFACTURING PROJECT
              </h3>
              {hasUnsavedBopChanges && (
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  · Unsaved changes in current routing
                </span>
              )}
            </div>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Select an active project to configure its process routing, CPM critical path, and BOM allocation.
            </p>
          </div>

          <div className="w-full sm:w-88">
            <Select
              value={selectedProject}
              onChange={(e) => handleProjectSelectChange(e.target.value)}
              disabled={isLoadingProjects && projects.length === 0}
              leftIcon={<Layers className="w-3.5 h-3.5" />}
              placeholder={
                isLoadingProjects
                  ? "Loading projects..."
                  : "Select manufacturing project..."
              }
              searchPlaceholder="Search SPK or project name..."
              options={projects.map((p) => ({
                value: p.id,
                label: `${p.spk_number ? `${p.spk_number} · ` : ""}${p.name}`,
                description: `${p.customer_name || "Internal Order"} · ${p.qty ?? 1} ${p.uom || "PCS"}`,
                badge:
                  p.bop_status === "AUTHORIZED"
                    ? "Authorized"
                    : p.bop_status === "DRAFT"
                      ? "Draft"
                      : "Pending",
                badgeTone:
                  p.bop_status === "AUTHORIZED"
                    ? "success"
                    : p.bop_status === "DRAFT"
                      ? "info"
                      : "neutral",
              }))}
            />
          </div>
        </div>
      </div>

      {/* Editor Content Area */}
      {selectedProject ? (
        <BopEngineeringEditor
          projectId={selectedProject}
          project={currentProject}
          onRefreshProject={fetchProjects}
          showPrintModal={showPrintModal}
          onPrintModalClose={() => setShowPrintModal(false)}
          onUnsavedChange={setHasUnsavedBopChanges}
        />
      ) : (
        <div className="bg-stone-50/60 dark:bg-stone-900/60 rounded-2xl border border-stone-200/80 dark:border-stone-800 p-14 text-center space-y-2.5 max-w-xl mx-auto mt-6">
          <Layers className="w-9 h-9 text-stone-300 dark:text-stone-600 mx-auto" />
          <h3 className="text-sm font-bold text-stone-800 dark:text-stone-200">
            No Project Selected
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            Select a manufacturing project above to configure its Bill of Process.
          </p>
        </div>
      )}

      {/* Unsaved-Changes Switch Guard Modal */}
      <Modal
        isOpen={pendingProjectSwitchId !== null}
        onClose={() => setPendingProjectSwitchId(null)}
        title="Unsaved BOP Routing Changes"
        size="sm"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              You have unsaved edits in the current Bill of Process routing. Switching projects now will discard those uncommitted changes.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-200 dark:border-stone-800">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setPendingProjectSwitchId(null)}
            >
              Stay &amp; Save Draft
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={handleConfirmDiscardAndSwitch}
            >
              Discard &amp; Switch
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
