import React, { useRef } from "react";
import { PrintTemplate } from "@/components/erp/PrintTemplate";
import { PdfPreviewWrapper } from "@/components/shared/PdfPreviewWrapper";
import { QrSigStampCard } from "@/components/shared/QrSigBadge";
import { SignatureIdentityBlock } from "@/components/shared/SignatureIdentityBlock";
import {
  resolveSignerIdentity,
  useUserDirectory,
} from "@/utils/signatureIdentity";
import { useAuth } from "@/contexts/AuthContext";
import { Modal } from "@/components/ui/Modal";

interface NdpPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  ndp: any;
  project?: any;
}

export const NdpPreviewModal: React.FC<NdpPreviewModalProps> = ({
  isOpen,
  onClose,
  ndp,
  project,
}) => {
  const { user } = useAuth();
  const directory = useUserDirectory();
  const printDocRef = useRef<HTMLDivElement>(null);

  if (!isOpen || !ndp) return null;

  const authIdentity = resolveSignerIdentity({
    rawSigner: ndp.authorized_by,
    explicitRole: ndp.authorized_role || "PRODUCTION",
    fallbackName: ndp.authorized_by || "Production Supervisor",
    fallbackTitle: ndp.authorized_role || "Production Supervisor",
    directory,
    currentUser: user,
  });

  const getCategoryLabel = (cat: string) => {
    switch (cat) {
      case "MATERIAL_DELAY":
        return "Material & Component Shortage / Delay";
      case "MACHINE_BREAKDOWN":
        return "Equipment & Machine Breakdown";
      case "QUALITY_REWORK":
        return "Quality Non-Conformance / Rework";
      case "DESIGN_REVISION":
        return "Engineering Clarification & Design Revision";
      case "FORCE_MAJEURE":
        return "External Factor / Force Majeure";
      default:
        return cat;
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="NOTICE TO DOWN PROCESS (NDP)"
      maxWidth="6xl"
      contentClassName="p-0 flex flex-col min-h-0 bg-stone-100"
      footer={
        <div className="w-full flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold border border-stone-200 bg-white hover:bg-stone-100 text-stone-700 cursor-pointer"
          >
            Close
          </button>
        </div>
      }
    >
      <div className="flex-1 min-h-0 w-full bg-stone-100/80 p-3 sm:p-6 custom-scrollbar overflow-y-auto">
        <PdfPreviewWrapper>
          <PrintTemplate
            ref={printDocRef}
            documentTitleId="NOTICE TO DOWN PROCESS"
            documentTitleEn="NOTICE TO DOWN PROCESS"
            documentNameId="notice to down process"
            documentNameEn="notice to down process"
            date={new Date(ndp.created_at || ndp.down_started_at).toLocaleDateString("en-GB", {
              timeZone: "Asia/Jakarta",
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
            referenceNumber={ndp.ndp_number}
            documentId={ndp.ndp_number}
            docType="NDP"
            signerIdentifier={authIdentity.username}
            signatureStatus={ndp.status === 'RESOLVED' ? "signed" : "unsigned"}
          >
            {/* Grid Metadata */}
            <div className="grid grid-cols-2 gap-6 mb-6 border-b border-stone-100 pb-4">
              <div>
                <div className="text-[8px] font-bold tracking-widest uppercase text-stone-900 mb-2 border-b border-stone-100 pb-1">
                  PROJECT IDENTIFICATION
                </div>
                <div className="text-xl font-black text-stone-900 mb-1 tracking-tight leading-none">
                  {project?.name || ndp.project_name || "N/A"}
                </div>
                <div className="text-[9px] font-medium text-stone-500 uppercase tracking-widest flex items-center gap-2">
                  <span>Work Order: {project?.spk_number || ndp.spk_number || "N/A"}</span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[8px] font-bold tracking-widest uppercase text-stone-900 mb-2 border-b border-stone-100 pb-1">
                  PRODUCTION CONTEXT
                </div>
                <div className="flex justify-between items-center text-[10px] font-medium mb-1">
                  <span className="text-stone-900 uppercase tracking-widest font-bold text-[8px]">PROCESS STEP:</span>
                  <span className="text-stone-700">{ndp.process_name || "Production Step"}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] font-medium mb-1">
                  <span className="text-stone-900 uppercase tracking-widest font-bold text-[8px]">START TIME:</span>
                  <span className="text-stone-700">{new Date(ndp.down_started_at || ndp.created_at).toLocaleString()}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] font-medium">
                  <span className="text-stone-900 uppercase tracking-widest font-bold text-[8px]">STATUS:</span>
                  <span className={`font-bold ${ndp.status === 'ACTIVE' ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {ndp.status === 'ACTIVE' ? 'ACTIVE / IN DOWN' : 'RESOLVED / RESUMED'}
                  </span>
                </div>
              </div>
            </div>

            {/* Root Cause Section */}
            <div className="mb-6">
              <div className="text-[8px] font-bold tracking-widest uppercase text-stone-900 mb-3 border-b border-stone-100 pb-1">
                ROOT CAUSE CATEGORY
              </div>
              <div className="p-3 bg-red-50/50 border border-red-200 rounded-xl text-xs font-bold text-red-700 w-full text-center tracking-wider">
                {getCategoryLabel(ndp.reason_category)}
              </div>
            </div>

            {/* Incident Details */}
            <div className="mb-6">
              <div className="text-[8px] font-bold tracking-widest uppercase text-stone-900 mb-3 border-b border-stone-100 pb-1">
                INCIDENT DETAIL & ENGINEERING NOTES
              </div>
              <div className="p-4 bg-white border border-stone-200 rounded-xl text-[10px] leading-relaxed text-stone-700 min-h-[90px] whitespace-pre-wrap">
                {ndp.reason_detail || "No detailed notes provided."}
              </div>
            </div>

            {/* Timing Stats */}
            <div className="grid grid-cols-2 gap-4 text-xs mb-8">
              <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-center">
                <span className="text-stone-400 block text-[9px] uppercase tracking-widest mb-1">Downtime Impact (Est)</span>
                <span className="font-bold text-stone-800 text-sm">{ndp.estimated_down_hours || 0} Hours</span>
              </div>
              <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-center">
                <span className="text-stone-400 block text-[9px] uppercase tracking-widest mb-1">Actual Downtime</span>
                <span className="font-bold text-stone-800 font-mono text-sm">
                  {ndp.actual_down_minutes ? `${ndp.actual_down_minutes} Minutes` : "In Progress..."}
                </span>
              </div>
            </div>

            {/* Signatures */}
            <div className="grid grid-cols-2 gap-12 mt-10 mb-4">
              <div className="text-center flex flex-col items-center">
                <div className="text-[10px] text-stone-900 font-black mb-2 uppercase tracking-wider">
                  Authorized By
                </div>
                <div className="min-h-14 flex items-center justify-center mb-1">
                  <QrSigStampCard
                    docType="NDP"
                    docId={ndp.ndp_number || String(ndp.id || "NDP")}
                    docRef={ndp.ndp_number}
                    slot="NDP_AUTH"
                    signerIdentifier={authIdentity.username}
                    title="PIN Verified"
                    subtitle={
                      ndp.created_at
                        ? new Date(ndp.created_at).toISOString().split("T")[0]
                        : "Ed25519 QRSig"
                    }
                    compact
                  />
                </div>
                <SignatureIdentityBlock
                  name={authIdentity.name}
                  departmentLevel={authIdentity.title}
                  compact
                  className="w-56"
                />
              </div>
              <div className="text-center flex flex-col items-center">
                <div className="text-[10px] text-stone-900 font-black mb-2 uppercase tracking-wider">
                  Digital Audit Stamp
                </div>
                <div className="min-h-14 flex items-center justify-center mb-1">
                  <div className="border border-emerald-200 bg-emerald-50/70 rounded-lg px-3 py-2 font-mono text-[9.5px] text-emerald-800 font-bold">
                    PIN VERIFIED — {new Date(ndp.created_at).toISOString().split("T")[0]}
                  </div>
                </div>
                <SignatureIdentityBlock
                  name={authIdentity.name}
                  departmentLevel={authIdentity.title}
                  compact
                  className="w-56"
                />
              </div>
            </div>
          </PrintTemplate>
        </PdfPreviewWrapper>
      </div>
    </Modal>
  );
};
