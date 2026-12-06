import React from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { ShieldAlert, ArrowRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

export const MissingPinWarningModal: React.FC = () => {
  const {
    user,
    missingPinWarning,
    closeMissingPinWarning,
    openProfileModal,
  } = useAuth();

  if (!user) return null;

  return (
    <Modal
      isOpen={missingPinWarning.isOpen}
      onClose={closeMissingPinWarning}
      maxWidth="sm"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-amber-50 border border-amber-200/80 flex items-center justify-center text-amber-600 shrink-0">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-stone-900 leading-tight">
              Daily Auth PIN Not Set
            </h3>
            <p className="text-[11px] text-stone-400 font-normal mt-0.5">
              Document Authorization &amp; Approval
            </p>
          </div>
        </div>
      }
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={closeMissingPinWarning}
          >
            Later
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => openProfileModal("pin")}
            rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
          >
            Set Daily Auth PIN
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-xs text-stone-600 leading-relaxed">
        <p>
          Your account does not have a{" "}
          <span className="font-semibold text-stone-900">
            6-digit Daily Auth PIN
          </span>{" "}
          configured yet. For transaction security, you must set your PIN before
          approving or authorizing any documents
          {missingPinWarning.contextLabel
            ? ` (${missingPinWarning.contextLabel})`
            : ""}
          .
        </p>
        <p className="text-[11px] text-stone-400">
          Click <span className="font-medium text-stone-700">Set Daily Auth PIN</span> below
          to go straight to your account PIN settings.
        </p>
      </div>
    </Modal>
  );
};
