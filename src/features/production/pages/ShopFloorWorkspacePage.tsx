import React, { useMemo } from "react";
import { WipMovementTable } from "@/features/production/components/wip/MovementTable";
import { FgrPreviewModal } from "@/features/production/components/FgrPreviewModal";
import { SpvChecklistTab } from "@/features/production/components/SpvChecklistTab";
import { PlanVsActualComparisonTab } from "@/features/production/components/PlanVsActualComparisonTab";
import { WotGenealogyModal } from "@/features/production/components/GenealogyModal";
import { useShopFloorWorkspace } from "../hooks/useShopFloorWorkspace";
import { IssueAndNdpTab } from "./terminal/IssueAndNdpTab";
import { FleetStatusTab, FloorRequestTab } from "./terminal/SecondaryTerminalTabs";
import { ShopFloorDock } from "./workspace/ShopFloorDock";
import { ShopFloorCommandBar } from "./workspace/ShopFloorCommandBar";
import { ShopFloorDirectoryView } from "./workspace/ShopFloorDirectoryView";
import { ShopFloorBlockDocument } from "./workspace/ShopFloorBlockDocument";
import { FinishedFgrArchiveView } from "./workspace/FinishedFgrArchiveView";
import type { TerminalProject } from "./terminal/types";

export function ShopFloorWorkspace() {
  const ws = useShopFloorWorkspace();

  const terminalProjectsMapped = useMemo<TerminalProject[]>(
    () =>
      ws.unifiedProjects.map((p) => ({
        id: p.id,
        name: p.name,
        spk_number: p.spk_number,
        customer: p.customer_name,
        status: p.status,
        qty: p.qty,
        due_date: p.due_date,
        lifecycle_stage: p.lifecycle_stage,
        total_wots: p.wot_count,
        active_wots: p.active_wots,
        completed_wots: p.completed_wot_count,
        today_record_count: p.today_record_count,
        total_record_count: p.total_record_count,
        issue_count: p.issue_count,
        open_issue_count: p.open_issue_count,
      })),
    [ws.unifiedProjects],
  );

  const ndpCombinedBadgeCount = ws.issueSummary.open_issues + ws.activeNdps.length;

  return (
    <div className="pb-16 space-y-4">
      <ShopFloorCommandBar
        workspaceMode={ws.workspaceMode}
        activeSurface={ws.activeSurface}
        onSelectSurface={ws.setActiveSurface}
        selectedProject={ws.selectedProject}
        selectedWot={ws.selectedWotObj}
        onClearWot={() => ws.handleSelectWot("")}
        terminalStationId={ws.terminalStationId}
        onStationChange={ws.setTerminalStationId}
        stationOptions={ws.stationOptions}
        isOffline={ws.isOffline}
        syncQueueCount={ws.syncQueue.length}
        isSyncing={ws.isSyncing}
        isLoading={ws.isLoading}
        onManualSync={ws.handleManualSync}
        onRefresh={() => {
          ws.loadWorkspaceData(false);
          if (ws.selectedProjectId) ws.loadProjectWots(ws.selectedProjectId, true);
        }}
        activeLineStops={ws.activeLineStops}
        onResumeStopLine={ws.handleResumeStopLine}
        kpi={ws.kpi}
        activeCommittedCount={ws.activeProjects.length}
        finishedCount={ws.finishedProjects.length}
        recordsToday={ws.terminalTotals.recordsToday}
        totalActiveWots={ws.terminalTotals.totalActiveWots}
        totalWots={ws.terminalTotals.totalWots}
        openIssuesCount={ws.issueSummary.open_issues}
        activeNdpsCount={ws.activeNdps.length}
        fleetAvailable={ws.fleetSummary.available}
        fleetTotal={ws.fleetSummary.total}
        fleetInUse={ws.fleetSummary.inUse}
        fleetBroken={ws.fleetSummary.broken}
      />

      {/* Top Sub-Header Horizontal Iconless Dock + Expandable Projects & WOTs Drawer */}
      <ShopFloorDock
        workspaceMode={ws.workspaceMode}
        activeSurface={ws.activeSurface}
        onSelectSurface={ws.setActiveSurface}
        projects={ws.unifiedProjects}
        activeProjectsCount={ws.activeProjects.length}
        finishedProjectsCount={ws.finishedProjects.length}
        pinnedProjectIds={ws.pinnedProjectIds}
        onTogglePin={ws.togglePinProject}
        selectedProjectId={ws.selectedProjectId}
        selectedWotId={ws.selectedWotId}
        wotsByProjectId={ws.wotsByProjectId}
        loadingWotsProjectId={ws.loadingWotsProjectId}
        onExpandProject={(projectId) => ws.loadProjectWots(projectId, false)}
        onOpenProjectDocument={ws.openProjectDocument}
        ndpBadgeCount={ndpCombinedBadgeCount}
        openRequestsCount={ws.openRequestsCount}
        checklistSummary={ws.checklistSummary}
        fleetBrokenCount={ws.fleetSummary.broken}
        fleetTotalCount={ws.fleetSummary.total}
      />

      {/* Full-Width Main Workspace Canvas */}
      <div className="min-w-0 space-y-4">

          {/* SURFACE 1: MULTI-VIEW DIRECTORY (BOARD / GRID / CALENDAR) */}
          {ws.activeSurface === "DIRECTORY" && (
            <ShopFloorDirectoryView
              viewMode={ws.directoryViewMode}
              onChangeViewMode={ws.setDirectoryViewMode}
              projects={ws.unifiedProjects}
              isLoading={ws.isLoading}
              pinnedProjectIds={ws.pinnedProjectIds}
              onTogglePin={ws.togglePinProject}
              onOpenDocument={(projId) => ws.openProjectDocument(projId, "")}
              onOpenFgr={ws.handleOpenProjectFgr}
              isOpeningFgrId={ws.isOpeningFgrId}
            />
          )}

          {/* SURFACE 2: PROJECT ANALYTICS & VISUALIZATION HUB (READ-ONLY) */}
          {ws.activeSurface === "DOCUMENT" && (
            <ShopFloorBlockDocument
              allProjects={ws.unifiedProjects}
              project={ws.selectedProject}
              isPinned={
                ws.selectedProject ? ws.pinnedProjectIds.includes(ws.selectedProject.id) : false
              }
              onTogglePin={ws.togglePinProject}
              onBackToDirectory={() => ws.setActiveSurface("DIRECTORY")}
              onJumpToPlanVsActual={() => ws.setActiveSurface("PLAN_VS_ACTUAL")}
              onOpenFgr={ws.handleOpenProjectFgr}
              isOpeningFgrId={ws.isOpeningFgrId}
              onSelectProject={ws.handleSelectProject}
              wots={ws.selectedProjectWots}
              scopeRollup={ws.scopeRollup}
              records={ws.wotRecords}
              pendingOfflineRecords={ws.pendingOfflineRecords}
            />
          )}

          {/* SURFACE 3: ISSUES & NDP CONTROL */}
          {ws.activeSurface === "ISSUES_NDP" && (
            <IssueAndNdpTab
              dailyIssues={ws.dailyIssues}
              issueSummary={ws.issueSummary}
              projects={terminalProjectsMapped}
              selectedProjectId={ws.selectedProjectId}
              activeNdps={ws.activeNdps}
              machineOptions={ws.machineOptions}
              loadingDashboard={ws.isLoading}
              onRefresh={() => ws.loadWorkspaceData(false)}
              ndpCategory={ws.ndpCategory}
              onNdpCategoryChange={ws.setNdpCategory}
              ndpProjectId={ws.ndpProjectId}
              onNdpProjectIdChange={ws.setNdpProjectId}
              ndpMachineId={ws.ndpMachineId}
              onNdpMachineIdChange={ws.setNdpMachineId}
              ndpSeverity={ws.ndpSeverity}
              onNdpSeverityChange={ws.setNdpSeverity}
              ndpDesc={ws.ndpDesc}
              onNdpDescChange={ws.setNdpDesc}
              linkedDailyRecord={ws.linkedDailyRecord}
              onSelectLinkedDailyRecord={ws.setLinkedDailyRecord}
              isSubmittingNdp={ws.isSubmittingNdp}
              onSubmitNdp={ws.handleSubmitNDP}
            />
          )}

          {/* SURFACE 4: FLOOR REQUESTS */}
          {ws.activeSurface === "FLOOR_REQUESTS" && (
            <FloorRequestTab
              frType={ws.frType}
              onFrTypeChange={ws.setFrType}
              frCategory={ws.frCategory}
              onFrCategoryChange={ws.setFrCategory}
              frTitle={ws.frTitle}
              onFrTitleChange={ws.setFrTitle}
              frQty={ws.frQty}
              onFrQtyChange={ws.setFrQty}
              frUnit={ws.frUnit}
              onFrUnitChange={ws.setFrUnit}
              frMachineId={ws.frMachineId}
              onFrMachineIdChange={ws.setFrMachineId}
              frDesc={ws.frDesc}
              onFrDescChange={ws.setFrDesc}
              frPhotoUrl={ws.frPhotoUrl}
              onFrPhotoUrlChange={ws.setFrPhotoUrl}
              machineOptions={ws.machineOptions}
              isSubmittingFr={ws.isSubmittingFr}
              onSubmitFloorRequest={ws.handleSubmitFloorRequest}
              requests={ws.requests}
              closingFrId={ws.closingFrId}
              onCloseFloorRequest={ws.handleCloseFloorRequest}
              loadingDashboard={ws.isLoading}
              onRefresh={() => ws.loadWorkspaceData(false)}
            />
          )}

          {/* SURFACE 5: PLAN VS ACTUAL COMPARISON + CONSOLIDATED DAILY LOG */}
          {ws.activeSurface === "PLAN_VS_ACTUAL" && (
            <PlanVsActualComparisonTab
              user={ws.user}
              projects={ws.unifiedProjects}
              defaultProjectId={ws.selectedProjectId || undefined}
              defaultWotId={ws.selectedWotId || undefined}
            />
          )}

          {/* SURFACE 6: STATION WIP LEDGER */}
          {ws.activeSurface === "WIP_LEDGER" && <WipMovementTable />}

          {/* SURFACE 7: SPV CHECKLISTS */}
          {ws.activeSurface === "SPV_CHECKLISTS" && (
            <SpvChecklistTab
              user={ws.user}
              defaultProjectId={ws.selectedProjectId || undefined}
              defaultStationId={ws.terminalStationId || undefined}
            />
          )}

          {/* SURFACE 8: MACHINE FLEET STATUS */}
          {ws.activeSurface === "FLEET" && (
            <FleetStatusTab
              machines={ws.machines}
              onReportBreakdown={(machineId) => {
                ws.setNdpMachineId(machineId);
                ws.setActiveSurface("ISSUES_NDP");
              }}
            />
          )}

          {/* SURFACE 9: FINISHED ORDERS & FGR ARCHIVE */}
          {ws.activeSurface === "FINISHED_FGR" && (
            <FinishedFgrArchiveView
              finishedProjects={ws.finishedProjects}
              isLoading={ws.isLoading}
              isOpeningFgrId={ws.isOpeningFgrId}
              onOpenFgr={ws.handleOpenProjectFgr}
              onOpenDocument={(projId) => ws.openProjectDocument(projId, "")}
            />
          )}
      </div>

      {/* WOT Travel Log Genealogy Modal */}
      {ws.genealogyWot && (
        <WotGenealogyModal
          isOpen={Boolean(ws.genealogyWot)}
          onClose={() => ws.setGenealogyWot(null)}
          wot={ws.genealogyWot}
        />
      )}

      {/* Finished Goods Receipt A4 Preview Modal */}
      {ws.selectedFgrDoc && ws.selectedFgrProject && (
        <FgrPreviewModal
          isOpen={Boolean(ws.selectedFgrDoc)}
          onClose={() => {
            ws.setSelectedFgrDoc(null);
            ws.setSelectedFgrProject(null);
          }}
          fgr={ws.selectedFgrDoc}
          project={{
            ...ws.selectedFgrProject,
            customer: ws.selectedFgrProject.customer_name,
          }}
        />
      )}
    </div>
  );
}

export default ShopFloorWorkspace;
