import React, { useCallback, useMemo } from "react";
import { CheckCircle2, ShieldCheck, X, SlidersHorizontal } from "lucide-react";
import { DocBlock, LayoutPreset, TargetDepartment } from "@/types/workspace";
import {
  BLOCK_TYPE_LABELS,
  DEPARTMENT_ROUTING_CONFIG,
  SignatureApprovalTier,
} from "./studioConfig";
import type { CanvaStudioState } from "./useStudioState";
import { StyleInspectorCard } from "./DocumentCanvasWidgets";
import { BlockInspectorControls } from "@/features/workspace/components/workspace/studio/inspector/BlockInspectorControls";
import { DocumentSettingsInspector } from "@/features/workspace/components/workspace/studio/inspector/DocumentSettingsInspector";
import {
  BlockLibraryContent,
  QuickInsertModal,
} from "@/features/workspace/components/workspace/studio/inspector/BlockLibrarySidebar";

interface StudioInspectorProps {
  isId: boolean;
  blocks: DocBlock[];
  selectedBlock: DocBlock | null;
  selectedIndex: number;
  onSelectBlock: (id: string | null) => void;
  onUpdateBlock: (id: string, updates: Partial<DocBlock>) => void;
  onDeleteBlock: (id: string) => void;
  onDuplicateBlock: (id: string) => void;
  onMoveBlock: (id: string, dir: "UP" | "DOWN") => void;
  onResetPosition: (id: string) => void;
  onSnapBlockCanvas: (id: string, target: "LEFT" | "CENTER" | "RIGHT" | "RESET") => void;
  docType: string;
  onDocTypeChange: (v: string) => void;
  department: string;
  onDepartmentChange: (v: string) => void;
  layoutPreset: LayoutPreset;
  onLayoutPresetChange: (v: LayoutPreset) => void;
  customWidthMm?: number;
  onCustomWidthMmChange?: (v: number) => void;
  customHeightMm?: number;
  onCustomHeightMmChange?: (v: number) => void;
  targetAuthName: string;
  onTargetAuthNameChange: (v: string) => void;
  targetAuthDept: TargetDepartment;
  targetAuthRole?: string;
  isHrFallbackRoute?: boolean;
  onTargetAuthDeptChange: (v: TargetDepartment) => void;
  onTargetAuthRoleChange?: (v: SignatureApprovalTier) => void;
  activeDeptConfig: (typeof DEPARTMENT_ROUTING_CONFIG)[TargetDepartment];
  readinessChecks?: Array<{
    id: string;
    label: string;
    passed: boolean;
    isWarning?: boolean;
    detail: string;
  }>;
  signerChain?: any[];
  versions?: any[];
  onCollapse?: () => void;
}

export const StudioInspector = React.memo(function StudioInspector({
  isId,
  blocks,
  selectedBlock,
  selectedIndex,
  onSelectBlock,
  onUpdateBlock,
  onDeleteBlock,
  onDuplicateBlock,
  onMoveBlock,
  onResetPosition,
  onSnapBlockCanvas,
  docType,
  onDocTypeChange,
  department,
  onDepartmentChange,
  layoutPreset,
  onLayoutPresetChange,
  customWidthMm = 210,
  onCustomWidthMmChange,
  customHeightMm = 297,
  onCustomHeightMmChange,
  targetAuthName,
  onTargetAuthNameChange,
  targetAuthDept,
  targetAuthRole = "HR_MANAGER",
  isHrFallbackRoute = false,
  onTargetAuthDeptChange,
  onTargetAuthRoleChange,
  activeDeptConfig,
  readinessChecks = [],
  signerChain = [],
  versions = [],
  onCollapse,
}: StudioInspectorProps) {
  const isKop = selectedBlock?.type === "OFFICIAL_LETTERHEAD" || Boolean(selectedBlock?.isLocked);
  const firstFooterIdx = useMemo(
    () => blocks.findIndex((b) => b.type === "FOOTER" || b.type === "FOOTER_BLOCK"),
    [blocks]
  );
  const lastBodyMovableIdx = firstFooterIdx >= 0 ? firstFooterIdx - 1 : blocks.length - 1;

  return (
    <>
      <div className="p-3 border-b border-stone-200/80 bg-stone-50 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-black text-stone-900 uppercase tracking-tight flex items-center gap-1.5">
          <SlidersHorizontal className="w-4 h-4 text-stone-700" />
          {isId ? "Inspektor" : "Inspector"}
        </span>
        <div className="flex items-center gap-1.5">
          {selectedBlock && (
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-stone-200/80 text-stone-700 truncate max-w-36">
              {BLOCK_TYPE_LABELS[selectedBlock.type] || selectedBlock.type}
            </span>
          )}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="p-1 rounded-lg text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 cursor-pointer shrink-0"
              title="Collapse Inspector"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs custom-scrollbar">
        {selectedBlock ? (
          isKop ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-amber-950 font-bold text-xs">
                  <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    {isId ? "Kop Surat Resmi Terstandarisasi" : "Standardized Official Letterhead"}
                  </span>
                </div>
                <p className="text-[11px] text-amber-900/90 leading-relaxed font-medium">
                  {isId
                    ? "Kop surat ini adalah identitas resmi CV. BATU EMAS GROUP yang disamakan persis dengan dokumen penawaran resmi dan tidak dapat diedit maupun dihapus demi standar tata naskah dinas."
                    : "This letterhead is the official CV. BATU EMAS GROUP identity, matching exported quotations, and cannot be edited or deleted."}
                </p>
              </div>
              <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl space-y-1.5 text-[11px] text-stone-700">
                <span className="text-[10px] font-bold text-stone-600 uppercase block mb-1">
                  {isId ? "Data Resmi Terdaftar" : "Registered Official Data"}
                </span>
                <div>
                  <b>Legal Entity:</b> CV. BATU EMAS GROUP
                </div>
                <div>
                  <b>Plant & Office:</b> Dusun Petahunan, Jajag, Gambiran, Banyuwangi 68486
                </div>
                <div>
                  <b>Phone:</b> 0811-1111-3993
                </div>
                <div>
                  <b>Email:</b> pavingjoss@gmail.com
                </div>
                <div className="text-amber-700 font-bold flex items-center gap-1 pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    {isId ? "Terpasang permanen di atas lembar" : "Permanently pinned at sheet top"}
                  </span>
                </div>
              </div>
              <button
                onClick={() => onSelectBlock(null)}
                className="w-full py-2 rounded-xl text-xs font-bold bg-white border border-stone-200 text-stone-600 hover:bg-stone-50 cursor-pointer"
              >
                {isId ? "Tutup pilihan" : "Deselect"}
              </button>
            </div>
          ) : (
            <BlockInspectorControls
              isId={isId}
              selectedBlock={selectedBlock}
              selectedIndex={selectedIndex}
              blocksCount={blocks.length}
              lastBodyMovableIdx={lastBodyMovableIdx}
              docType={docType}
              onUpdateBlock={onUpdateBlock}
              onDeleteBlock={onDeleteBlock}
              onDuplicateBlock={onDuplicateBlock}
              onMoveBlock={onMoveBlock}
              onResetPosition={onResetPosition}
              onSnapBlockCanvas={onSnapBlockCanvas}
            />
          )
        ) : (
          <DocumentSettingsInspector
            blocks={blocks}
            onSelectBlock={onSelectBlock}
            docType={docType}
            onDocTypeChange={onDocTypeChange}
            department={department}
            onDepartmentChange={onDepartmentChange}
            layoutPreset={layoutPreset}
            onLayoutPresetChange={onLayoutPresetChange}
            customWidthMm={customWidthMm}
            onCustomWidthMmChange={onCustomWidthMmChange}
            customHeightMm={customHeightMm}
            onCustomHeightMmChange={onCustomHeightMmChange}
            targetAuthName={targetAuthName}
            onTargetAuthNameChange={onTargetAuthNameChange}
            targetAuthDept={targetAuthDept}
            targetAuthRole={targetAuthRole}
            isHrFallbackRoute={isHrFallbackRoute}
            onTargetAuthDeptChange={onTargetAuthDeptChange}
            onTargetAuthRoleChange={onTargetAuthRoleChange}
            activeDeptConfig={activeDeptConfig}
            readinessChecks={readinessChecks}
            signerChain={signerChain}
            versions={versions}
          />
        )}
      </div>
    </>
  );
});

export const LayerPanel = React.memo(function LayerPanel({
  state,
  mode,
}: {
  state: CanvaStudioState;
  mode: "left-desktop" | "right-desktop" | "overlays";
}) {
  const {
    isId,
    insertBlock,
    libraryQuery,
    setLibraryQuery,
    sidebarTab,
    setSidebarTab,
    filteredLibrary,
    blocks,
    selectedBlock,
    setSelectedBlockId,
    updateBlock,
    deleteBlock,
    duplicateBlock,
    moveBlock,
    resetBlockPosition,
    snapBlockOnCanvas,
    docType,
    setDocType,
    setDirty,
    department,
    setDepartment,
    layoutPreset,
    setLayoutPreset,
    customWidthMm,
    setCustomWidthMm,
    customHeightMm,
    setCustomHeightMm,
    targetAuthName,
    setTargetAuthName,
    targetAuthDept,
    targetAuthRole,
    isHrFallbackRoute,
    handleChangeTargetDepartment,
    handleChangeTargetRole,
    activeDeptConfig,
    readinessChecks,
    signerChain,
    versions,
    showLeftPanel,
    setShowLeftPanel,
    showRightPanel,
    setShowRightPanel,
    rightInspectorOpen,
    setRightInspectorOpen,
    layoutMode,
    quickInsertIndex,
    setQuickInsertIndex,
    pageSetup,
    showStyleInspector,
    setShowStyleInspector,
    applyStylePreset,
  } = state;

  const selectedIndex = useMemo(
    () => (selectedBlock ? blocks.findIndex((b) => b.id === selectedBlock.id) : -1),
    [blocks, selectedBlock]
  );

  const handleDocTypeChange = useCallback(
    (v: string) => {
      setDocType(v);
      setDirty(true);
    },
    [setDocType, setDirty]
  );
  const handleDepartmentChange = useCallback(
    (v: string) => {
      setDepartment(v);
      setDirty(true);
    },
    [setDepartment, setDirty]
  );
  const handleLayoutPresetChange = useCallback(
    (v: LayoutPreset) => {
      setLayoutPreset(v);
      setDirty(true);
    },
    [setLayoutPreset, setDirty]
  );
  const handleCustomWidthMmChange = useCallback(
    (v: number) => {
      setCustomWidthMm(v);
      setDirty(true);
    },
    [setCustomWidthMm, setDirty]
  );
  const handleCustomHeightMmChange = useCallback(
    (v: number) => {
      setCustomHeightMm(v);
      setDirty(true);
    },
    [setCustomHeightMm, setDirty]
  );
  const handleTargetAuthNameChange = useCallback(
    (v: string) => {
      setTargetAuthName(v);
      setDirty(true);
    },
    [setTargetAuthName, setDirty]
  );
  const handleCollapseRightInspector = useCallback(
    () => setRightInspectorOpen(false),
    [setRightInspectorOpen]
  );
  const handleMobileSelectBlock = useCallback(
    (id: string | null) => {
      setSelectedBlockId(id);
      if (id) setShowRightPanel(false);
    },
    [setSelectedBlockId, setShowRightPanel]
  );
  const handleMobileDeleteBlock = useCallback(
    (id: string) => {
      deleteBlock(id);
      setShowRightPanel(false);
    },
    [deleteBlock, setShowRightPanel]
  );
  const handleResetBlockStyle = useCallback(() => applyStylePreset("NORMAL"), [applyStylePreset]);
  const handleCloseStyleInspector = useCallback(
    () => setShowStyleInspector(false),
    [setShowStyleInspector]
  );
  const handleCloseQuickInsert = useCallback(
    () => setQuickInsertIndex(null),
    [setQuickInsertIndex]
  );

  if (mode === "left-desktop") {
    return (
      <aside className="hidden lg:flex w-72 xl:w-80 bg-white border-r border-stone-200/90 flex-col shrink-0 z-10">
        <BlockLibraryContent
          libraryQuery={libraryQuery}
          onLibraryQueryChange={setLibraryQuery}
          sidebarTab={sidebarTab}
          onSidebarTabChange={setSidebarTab}
          filteredLibrary={filteredLibrary}
          onInsertBlock={insertBlock}
        />
      </aside>
    );
  }

  if (mode === "right-desktop") {
    if (!rightInspectorOpen || layoutMode === "FOCUS") return null;
    return (
      <aside className="hidden lg:flex w-72 xl:w-80 bg-white border-l border-stone-200/90 flex-col shrink-0 z-10">
        {showStyleInspector && (
          <div className="p-3 border-b border-stone-200 bg-stone-50/70 shrink-0">
            <StyleInspectorCard
              selectedBlock={selectedBlock}
              pageSetup={pageSetup}
              onResetBlockStyle={handleResetBlockStyle}
              onClose={handleCloseStyleInspector}
            />
          </div>
        )}
        <StudioInspector
          isId={isId}
          blocks={blocks}
          selectedBlock={selectedBlock}
          selectedIndex={selectedIndex}
          onSelectBlock={setSelectedBlockId}
          onUpdateBlock={updateBlock}
          onDeleteBlock={deleteBlock}
          onDuplicateBlock={duplicateBlock}
          onMoveBlock={moveBlock}
          onResetPosition={resetBlockPosition}
          onSnapBlockCanvas={snapBlockOnCanvas}
          docType={docType}
          onDocTypeChange={handleDocTypeChange}
          department={department}
          onDepartmentChange={handleDepartmentChange}
          layoutPreset={layoutPreset}
          onLayoutPresetChange={handleLayoutPresetChange}
          customWidthMm={customWidthMm}
          onCustomWidthMmChange={handleCustomWidthMmChange}
          customHeightMm={customHeightMm}
          onCustomHeightMmChange={handleCustomHeightMmChange}
          targetAuthName={targetAuthName}
          onTargetAuthNameChange={handleTargetAuthNameChange}
          targetAuthDept={targetAuthDept}
          targetAuthRole={targetAuthRole}
          isHrFallbackRoute={isHrFallbackRoute}
          onTargetAuthDeptChange={handleChangeTargetDepartment}
          onTargetAuthRoleChange={handleChangeTargetRole}
          activeDeptConfig={activeDeptConfig}
          readinessChecks={readinessChecks}
          signerChain={signerChain}
          versions={versions}
          onCollapse={handleCollapseRightInspector}
        />
      </aside>
    );
  }

  return (
    <>
      {showLeftPanel && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div className="absolute inset-0 bg-stone-950/40" onClick={() => setShowLeftPanel(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-80 max-w-[85vw] bg-white shadow-2xl flex flex-col animate-in slide-in-from-left duration-200">
            <div className="p-3 border-b border-stone-200 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wide text-stone-900">
                Block Library
              </span>
              <button
                onClick={() => setShowLeftPanel(false)}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <BlockLibraryContent
              libraryQuery={libraryQuery}
              onLibraryQueryChange={setLibraryQuery}
              sidebarTab={sidebarTab}
              onSidebarTabChange={setSidebarTab}
              filteredLibrary={filteredLibrary}
              onInsertBlock={insertBlock}
            />
          </aside>
        </div>
      )}

      {showRightPanel && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div className="absolute inset-0 bg-stone-950/40" onClick={() => setShowRightPanel(false)} />
          <aside className="absolute right-0 top-0 bottom-0 w-80 max-w-[85vw] bg-white shadow-2xl flex flex-col animate-in slide-in-from-right duration-200">
            <div className="p-3 border-b border-stone-200 flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wide text-stone-900">
                Inspector & Settings
              </span>
              <button
                onClick={() => setShowRightPanel(false)}
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {showStyleInspector && (
              <div className="p-3 border-b border-stone-200 bg-stone-50/70 shrink-0">
                <StyleInspectorCard
                  selectedBlock={selectedBlock}
                  pageSetup={pageSetup}
                  onResetBlockStyle={handleResetBlockStyle}
                  onClose={handleCloseStyleInspector}
                />
              </div>
            )}
            <StudioInspector
              isId={isId}
              blocks={blocks}
              selectedBlock={selectedBlock}
              selectedIndex={selectedIndex}
              onSelectBlock={handleMobileSelectBlock}
              onUpdateBlock={updateBlock}
              onDeleteBlock={handleMobileDeleteBlock}
              onDuplicateBlock={duplicateBlock}
              onMoveBlock={moveBlock}
              onResetPosition={resetBlockPosition}
              onSnapBlockCanvas={snapBlockOnCanvas}
              docType={docType}
              onDocTypeChange={handleDocTypeChange}
              department={department}
              onDepartmentChange={handleDepartmentChange}
              layoutPreset={layoutPreset}
              onLayoutPresetChange={handleLayoutPresetChange}
              customWidthMm={customWidthMm}
              onCustomWidthMmChange={handleCustomWidthMmChange}
              customHeightMm={customHeightMm}
              onCustomHeightMmChange={handleCustomHeightMmChange}
              targetAuthName={targetAuthName}
              onTargetAuthNameChange={handleTargetAuthNameChange}
              targetAuthDept={targetAuthDept}
              targetAuthRole={targetAuthRole}
              isHrFallbackRoute={isHrFallbackRoute}
              onTargetAuthDeptChange={handleChangeTargetDepartment}
              onTargetAuthRoleChange={handleChangeTargetRole}
              activeDeptConfig={activeDeptConfig}
              readinessChecks={readinessChecks}
              signerChain={signerChain}
              versions={versions}
            />
          </aside>
        </div>
      )}

      {quickInsertIndex !== null && (
        <QuickInsertModal
          isId={isId}
          quickInsertIndex={quickInsertIndex}
          onClose={handleCloseQuickInsert}
          onInsertBlock={insertBlock}
        />
      )}
    </>
  );
});
