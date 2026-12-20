import React from "react";
import { Modal } from "@/shared/ui/Modal";
import { AlertCircle, ShieldCheck, CheckCircle2, X, ShieldAlert, ArrowRight } from "lucide-react";
import { useAuth } from "@/shared/contexts/AuthContext";

interface PrqConfirmModalProps {
  prqConfirmModal: {
    isOpen: boolean;
    type: string;
    title: string;
    message: string;
    reasonInput?: string;
    authPin?: string;
    data?: any;
  };
  setPrqConfirmModal: React.Dispatch<React.SetStateAction<any>>;
  handleSavePayrollRequisition: (submitToFinance: boolean) => void;
  isSavingPrq: boolean;
  handleExecuteCancelPrq: (id: string, reason: string) => void;
  handleExecuteDeletePrq: (id: string) => void;
}

export const PrqConfirmModal: React.FC<PrqConfirmModalProps> = ({
  prqConfirmModal,
  setPrqConfirmModal,
  handleSavePayrollRequisition,
  isSavingPrq,
  handleExecuteCancelPrq,
  handleExecuteDeletePrq,
}) => {
  const { user, openProfileModal } = useAuth();
  const hasDailyPin = Boolean(user?.has_daily_pin);
  const needsPin =
    prqConfirmModal.type === "SUBMIT_PRQ" ||
    prqConfirmModal.type === "CANCEL_PRQ";
  const pinValid = /^\d{6}$/.test(String(prqConfirmModal.authPin || ""));

  return (
    <Modal
      isOpen={prqConfirmModal.isOpen}
      onClose={() => setPrqConfirmModal((prev: any) => ({ ...prev, isOpen: false }))}
      title={prqConfirmModal.title}
      maxWidth="lg"
      footer={
        <div className="flex flex-wrap justify-end gap-2.5 w-full">
          <button
            type="button"
            onClick={() =>
              setPrqConfirmModal((prev: any) => ({ ...prev, isOpen: false }))
            }
            className="px-4 py-2.5 bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
          >
            Cancel
          </button>

          {prqConfirmModal.type === "SUBMIT_PRQ" && (
            <button
              type="button"
              onClick={() => handleSavePayrollRequisition(true)}
              disabled={isSavingPrq || !hasDailyPin || !pinValid}
              className="px-5 py-2.5 bg-stone-900 hover:bg-stone-800 text-white text-xs font-black rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isSavingPrq ? "Submitting..." : "Yes, Submit to Finance"}
              </span>
            </button>
          )}

          {prqConfirmModal.type === "CANCEL_PRQ" && (
            <button
              type="button"
              disabled={isSavingPrq || !hasDailyPin || !pinValid}
              onClick={() =>
                handleExecuteCancelPrq(
                  prqConfirmModal.data?.id,
                  prqConfirmModal.reasonInput || ""
                )
              }
              className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
              <span>{isSavingPrq ? "Processing..." : "Confirm Cancel PRq"}</span>
            </button>
          )}

          {prqConfirmModal.type === "DELETE_PRQ" && (
            <button
              type="button"
              disabled={isSavingPrq}
              onClick={() => handleExecuteDeletePrq(prqConfirmModal.data?.id)}
              className="px-5 py-2.5 bg-[#b02524] hover:bg-[#961f1e] text-white text-xs font-black rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <span>{isSavingPrq ? "Processing..." : "Yes, Permanently Delete"}</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4 text-left">
        <div className="flex items-start gap-3 p-3.5 bg-stone-50 rounded-2xl border border-stone-200 text-stone-700 text-xs">
          <AlertCircle className="w-5 h-5 text-stone-700 shrink-0 mt-0.5" />
          <p className="font-semibold leading-relaxed">
            {prqConfirmModal.message}
          </p>
        </div>

        {prqConfirmModal.type === "CANCEL_PRQ" && (
          <div className="space-y-1.5">
            <label className="text-[10px] font-black text-stone-500 uppercase tracking-widest block">
              Reason for PRq Cancellation
            </label>
            <textarea
              rows={3}
              value={prqConfirmModal.reasonInput || ""}
              onChange={(e) =>
                setPrqConfirmModal((prev: any) => ({
                  ...prev,
                  reasonInput: e.target.value,
                }))
              }
              placeholder="State the cancellation reason for audit archives..."
              className="w-full p-3 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold focus:outline-none focus:border-stone-900"
            />
          </div>
        )}

        {needsPin && !hasDailyPin && (
          <div className="space-y-2.5 p-3.5 bg-amber-50/80 rounded-2xl border border-amber-200 text-left">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-bold text-stone-900">
                  Daily Auth PIN Not Set
                </p>
                <p className="text-[11px] text-stone-600 leading-relaxed">
                  Please set your 6-digit Daily Auth PIN in your profile before submitting or cancelling a PRq.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPrqConfirmModal((prev: any) => ({ ...prev, isOpen: false }));
                openProfileModal("pin");
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 text-white text-[11px] font-semibold hover:bg-stone-800 transition-colors cursor-pointer"
            >
              <span>Set Daily Auth PIN</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {needsPin && hasDailyPin && (
          <div className="space-y-1.5 p-3.5 bg-stone-100/80 rounded-2xl border border-stone-200 text-left">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[10px] font-black text-stone-700 uppercase tracking-widest flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-stone-800" />
                <span>Auth System: 6-Digit Authorization PIN</span>
              </label>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={prqConfirmModal.authPin || ""}
              onChange={(e) =>
                setPrqConfirmModal((prev: any) => ({
                  ...prev,
                  authPin: e.target.value.replace(/\D/g, "").slice(0, 6),
                }))
              }
              placeholder="Enter 6-digit Daily Auth PIN"
              className="w-full p-2.5 bg-white border border-stone-300 rounded-xl text-xs font-mono font-bold tracking-[0.3em] text-center focus:outline-none focus:border-stone-900 transition-all placeholder:tracking-normal placeholder:font-sans"
            />
            <p className="text-[10px] text-stone-500 font-medium leading-normal">
              Verify authorization using your account&apos;s 6-digit Daily Auth PIN.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
};
