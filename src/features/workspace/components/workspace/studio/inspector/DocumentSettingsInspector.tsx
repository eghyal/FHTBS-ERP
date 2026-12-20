import React from "react";
import {
  CheckCircle2,
  ShieldCheck,
  AlertTriangle,
  Lock,
} from "lucide-react";
import { cn } from "@/utils/format";
import { DocBlock, LayoutPreset, TargetDepartment } from "@/types/workspace";
import {
  ERP_DEPARTMENT_OPTIONS,
  normalizeDepartmentToRole,
} from "@/constants/rbac";
import {
  BLOCK_TYPE_LABELS,
  DEPARTMENT_ROUTING_CONFIG,
  PAPER_FORMAT_OPTIONS,
  extractTierFromRole,
  SignatureApprovalTier,
} from "@/features/workspace/components/workspace/studio/studioConfig";

export interface DocumentSettingsInspectorProps {
  blocks: DocBlock[];
  onSelectBlock: (id: string | null) => void;
  docType: string;
  onDocTypeChange: (v: string) => void;
  department: string;
  onDepartmentChange: (v: string) => void;
  layoutPreset: LayoutPreset;
  onLayoutPresetChange: (v: LayoutPreset) => void;
  customWidthMm: number;
  onCustomWidthMmChange?: (v: number) => void;
  customHeightMm: number;
  onCustomHeightMmChange?: (v: number) => void;
  targetAuthName: string;
  onTargetAuthNameChange: (v: string) => void;
  targetAuthDept: TargetDepartment;
  targetAuthRole: string;
  isHrFallbackRoute: boolean;
  onTargetAuthDeptChange: (v: TargetDepartment) => void;
  onTargetAuthRoleChange?: (v: SignatureApprovalTier) => void;
  activeDeptConfig: (typeof DEPARTMENT_ROUTING_CONFIG)[TargetDepartment];
  readinessChecks: Array<{
    id: string;
    label: string;
    passed: boolean;
    isWarning?: boolean;
    detail: string;
  }>;
  signerChain: any[];
  versions: any[];
}

export const DocumentSettingsInspector = React.memo(function DocumentSettingsInspector({
  blocks,
  onSelectBlock,
  docType,
  onDocTypeChange,
  department,
  onDepartmentChange,
  layoutPreset,
  onLayoutPresetChange,
  customWidthMm,
  onCustomWidthMmChange,
  customHeightMm,
  onCustomHeightMmChange,
  targetAuthName,
  onTargetAuthNameChange,
  targetAuthDept,
  targetAuthRole,
  isHrFallbackRoute,
  onTargetAuthDeptChange,
  onTargetAuthRoleChange,
  activeDeptConfig,
  readinessChecks,
  signerChain,
  versions,
}: DocumentSettingsInspectorProps) {
  return (
    <div className="space-y-4">
      <div
        className={cn(
          "p-3 rounded-xl border space-y-1.5",
          isHrFallbackRoute ? "bg-amber-50/90 border-amber-200" : "bg-stone-100 border-stone-200"
        )}
      >
        <div className="font-bold text-stone-900 flex items-center justify-between gap-1.5 text-xs">
          <span className="flex items-center gap-1.5">
            <ShieldCheck
              className={cn(
                "w-4 h-4",
                isHrFallbackRoute ? "text-amber-600" : "text-stone-800"
              )}
            />
            <span>Active Approval Routing</span>
          </span>
          <span
            className={cn(
              "text-[9px] font-mono px-1.5 py-0.5 rounded font-bold uppercase",
              isHrFallbackRoute
                ? "bg-amber-200/80 text-amber-900"
                : "bg-stone-900 text-white"
            )}
          >
            {isHrFallbackRoute ? "HR FALLBACK" : "SIGNATURE ROUTE"}
          </span>
        </div>
        <div className="text-[11px] text-stone-900">
          Target Department: <b>{activeDeptConfig.deptNameEn}</b>
        </div>
        <div className="text-[10px] text-stone-600 font-mono">
          Target Role: <b>{targetAuthRole}</b>
        </div>
        <p className="text-[10.5px] text-stone-600 leading-snug">
          {isHrFallbackRoute
            ? "No signature block is placed on the canvas. This document will automatically route to Human Resource (HR) upon submission."
            : activeDeptConfig.descriptionEn}
        </p>
      </div>

      {readinessChecks.length > 0 && (
        <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
          <span className="text-[10px] font-bold text-stone-600 uppercase flex items-center justify-between">
            <span>Pre-Submission Readiness</span>
            <span className="font-mono text-stone-800">
              {readinessChecks.filter((c) => c.passed).length}/{readinessChecks.length}
            </span>
          </span>
          <div className="space-y-1.5">
            {readinessChecks.map((chk) => (
              <div
                key={chk.id}
                className="flex items-start gap-2 p-2 rounded-lg bg-white border border-stone-200/80 text-[11px]"
              >
                {chk.passed ? (
                  <CheckCircle2
                    className={cn(
                      "w-3.5 h-3.5 shrink-0 mt-0.5",
                      chk.isWarning ? "text-amber-500" : "text-emerald-600"
                    )}
                  />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-stone-800 leading-tight">{chk.label}</div>
                  <div className="text-[10px] text-stone-500 truncate">{chk.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2.5">
        <span className="text-[10px] font-bold text-stone-600 uppercase block">
          Document Settings
        </span>
        <div>
          <label className="text-[9px] text-stone-500 font-bold block mb-0.5">
            Document Type
          </label>
          <select
            value={docType}
            onChange={(e) => onDocTypeChange(e.target.value)}
            className="w-full text-xs p-2 bg-white border border-stone-200 rounded-lg font-bold outline-none focus:border-amber-500 cursor-pointer"
          >
            <option value="MEMORANDUM">Memorandum</option>
            <option value="INTERNAL_POLICY">Internal Policy / SOP</option>
            <option value="AUTHORIZATION_LETTER">Authorization Letter</option>
            <option value="SURAT_PERINTAH">Work Order Letter</option>
            <option value="BERITA_ACARA">Handover Certificate</option>
            <option value="LAINNYA">Other</option>
          </select>
        </div>
        <div>
          <label className="text-[9px] text-stone-500 font-bold block mb-0.5">
            Authoring Department
          </label>
          <select
            value={normalizeDepartmentToRole(department)}
            onChange={(e) => onDepartmentChange(e.target.value)}
            className="w-full text-xs p-2 bg-white border border-stone-200 rounded-lg font-medium outline-none focus:border-amber-500 cursor-pointer"
          >
            {ERP_DEPARTMENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-[9px] text-stone-500 font-bold block mb-0.5">
            Target Authorization Department
          </label>
          <select
            value={targetAuthDept}
            onChange={(e) => onTargetAuthDeptChange(e.target.value as TargetDepartment)}
            className="w-full text-xs p-2 bg-white border border-stone-300 rounded-lg font-bold text-stone-900 outline-none focus:border-stone-900 cursor-pointer"
          >
            {ERP_DEPARTMENT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {onTargetAuthRoleChange && (
          <div>
            <label className="text-[9px] text-stone-500 font-bold block mb-1">
              Target Approval Role Tier
            </label>
            <div className="grid grid-cols-3 gap-1">
              {(["SUPERVISOR", "MANAGER", "FC"] as SignatureApprovalTier[]).map((tier) => {
                const activeTier = extractTierFromRole(targetAuthRole, targetAuthDept);
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => onTargetAuthRoleChange(tier)}
                    className={cn(
                      "py-1.5 px-2 rounded-lg text-[10px] font-bold border cursor-pointer transition-colors",
                      activeTier === tier
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-200 hover:bg-stone-100"
                    )}
                  >
                    {tier === "FC" ? "FC" : tier === "SUPERVISOR" ? "Supervisor" : "Manager"}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div>
          <label className="text-[9px] text-stone-500 font-bold block mb-0.5">
            Authorizer Name (optional)
          </label>
          <input
            type="text"
            value={targetAuthName}
            onChange={(e) => onTargetAuthNameChange(e.target.value)}
            placeholder="e.g. Mr. Haryanto"
            className="w-full text-xs p-2 bg-white border border-stone-200 rounded-lg font-medium outline-none focus:border-stone-900"
          />
        </div>
      </div>

      <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2.5">
        <span className="text-[10px] font-bold text-stone-600 uppercase block">
          Paper Format & Size
        </span>
        <select
          value={layoutPreset}
          onChange={(e) => onLayoutPresetChange(e.target.value as LayoutPreset)}
          className="w-full text-xs p-2 bg-white border border-stone-300 rounded-lg font-bold text-stone-900 outline-none focus:border-stone-900 cursor-pointer"
        >
          {PAPER_FORMAT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {layoutPreset === "CUSTOM" && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <label className="text-[9px] font-bold text-stone-500 uppercase block mb-0.5">
                Width (mm)
              </label>
              <input
                type="number"
                min={60}
                max={600}
                value={customWidthMm}
                onChange={(e) =>
                  onCustomWidthMmChange?.(
                    Math.max(60, Math.min(600, Number(e.target.value) || 210))
                  )
                }
                className="w-full px-2 py-1.5 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
            <div>
              <label className="text-[9px] font-bold text-stone-500 uppercase block mb-0.5">
                Height (mm)
              </label>
              <input
                type="number"
                min={80}
                max={840}
                value={customHeightMm}
                onChange={(e) =>
                  onCustomHeightMmChange?.(
                    Math.max(80, Math.min(840, Number(e.target.value) || 297))
                  )
                }
                className="w-full px-2 py-1.5 text-xs font-mono font-bold bg-white border border-stone-200 rounded-lg outline-none focus:border-stone-900"
              />
            </div>
          </div>
        )}
      </div>

      {signerChain.length > 0 && (
        <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
          <span className="text-[10px] font-bold text-stone-600 uppercase block">
            Sequential Signer Chain ({signerChain.length})
          </span>
          <div className="space-y-1.5">
            {signerChain.map((step: any) => (
              <div
                key={step.step}
                className="p-2 rounded-lg bg-white border border-stone-200 flex items-center justify-between text-[11px]"
              >
                <div className="min-w-0">
                  <div className="font-bold text-stone-900 truncate">
                    Step #{step.step}: {step.department}
                  </div>
                  <div className="text-[10px] text-stone-500 font-mono truncate">
                    {step.signatoryTitle}
                  </div>
                </div>
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase",
                    step.status === "APPROVED"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-amber-50 text-amber-800 border border-amber-200"
                  )}
                >
                  {step.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {versions && versions.length > 0 && (
        <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
          <span className="text-[10px] font-bold text-stone-600 uppercase block">
            Revision History ({versions.length})
          </span>
          <div className="space-y-1.5 max-h-40 overflow-y-auto custom-scrollbar">
            {versions.map((ver: any) => (
              <div
                key={ver.id || ver.version}
                className="p-2 rounded-lg bg-white border border-stone-200 text-[10.5px]"
              >
                <div className="flex items-center justify-between font-bold text-stone-800">
                  <span>Version v{ver.version}</span>
                  <span className="text-[9.5px] font-mono text-stone-400">
                    {ver.created_at ? new Date(ver.created_at).toLocaleDateString("en-GB") : ""}
                  </span>
                </div>
                <div className="text-[10px] text-stone-500 truncate">
                  {ver.change_summary ||
                    ver.changeSummary ||
                    `Saved by ${ver.created_by_username || "User"}`}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl space-y-2">
        <span className="text-[10px] font-bold text-stone-600 uppercase block">
          Document Structure
        </span>
        <div className="space-y-1 max-h-56 overflow-y-auto custom-scrollbar">
          {blocks.map((b, i) => (
            <button
              key={b.id}
              onClick={() => onSelectBlock(b.id)}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-white border border-transparent hover:border-stone-200 transition-all cursor-pointer"
            >
              <span className="text-[9px] font-mono font-bold text-stone-400 w-5 shrink-0">
                {i + 1}
              </span>
              <span className="text-[11px] font-bold text-stone-700 truncate flex-1">
                {BLOCK_TYPE_LABELS[b.type] || b.type}
              </span>
              {(b.type === "OFFICIAL_LETTERHEAD" ||
                b.type === "FOOTER" ||
                b.type === "FOOTER_BLOCK" ||
                b.isLocked) && <Lock className="w-3 h-3 text-amber-600 shrink-0" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});
