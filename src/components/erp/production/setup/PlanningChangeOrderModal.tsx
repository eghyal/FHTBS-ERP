import React, { useState, useEffect, useRef } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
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
import {
  ShieldCheck,
  KeyRound,
  AlertTriangle,
  ArrowRight,
  Lock,
  Boxes,
  Truck,
  FileDiff,
} from "lucide-react";
import { cn } from "@/utils/format";

export interface PcoDiffItem {
  field: string;
  label: string;
  scope: "GLOBAL" | "PROCESS";
  process_id?: string;
  process_name?: string;
  before: string;
  after: string;
}

export const PCO_CATEGORY_OPTIONS = [
  { value: "SCHEDULE_SHIFT", label: "Schedule Shift / Timeline Adjustment" },
  { value: "LOT_SIZE_ADJUSTMENT", label: "WOT Sub-Lot Size Adjustment" },
  { value: "CAPACITY_MACHINE_CHANGE", label: "Machine / Capacity / Cycle Time Change" },
  { value: "CUSTOMER_MANDATE", label: "Customer / Management Mandate" },
  { value: "OTHER", label: "Other Operational Change" },
] as const;

interface PlanningChangeOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectCode: string;
  projectName: string;
  currentRevision: number;
  changesDiff: PcoDiffItem[];
  protectedWotsCount: number;
  unstartedWotsCount: number;
  hasActiveProcPlan: boolean;
  procPlanCode?: string | null;
  isSubmitting: boolean;
  errorMessage?: string | null;
  onSubmitPco: (payload: {
    pco_category: string;
    pco_reason: string;
    auth_pin: string;
  }) => Promise<void>;
}

export const PlanningChangeOrderModal: React.FC<PlanningChangeOrderModalProps> = ({
  isOpen,
  onClose,
  projectCode,
  projectName,
  currentRevision,
  changesDiff,
  protectedWotsCount,
  unstartedWotsCount,
  hasActiveProcPlan,
  procPlanCode,
  isSubmitting,
  errorMessage,
  onSubmitPco,
}) => {
  const [category, setCategory] = useState<string>("SCHEDULE_SHIFT");
  const [reason, setReason] = useState<string>("");
  const [authPin, setAuthPin] = useState<string>("");
  const [localError, setLocalError] = useState<string | null>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setCategory("SCHEDULE_SHIFT");
      setReason("");
      setAuthPin("");
      setLocalError(null);
    } else {
      // Auto-select smart default category based on detected changes
      const fields = new Set(changesDiff.map((d) => d.field));
      if (fields.has("lot_size")) {
        setCategory("LOT_SIZE_ADJUSTMENT");
      } else if (
        fields.has("assigned_machine_ids") ||
        fields.has("machine_efficiency_multiplier") ||
        fields.has("cycle_time_minutes") ||
        fields.has("shift_hours")
      ) {
        setCategory("CAPACITY_MACHINE_CHANGE");
      } else {
        setCategory("SCHEDULE_SHIFT");
      }
      setLocalError(null);
    }
  }, [isOpen, changesDiff]);

  const nextRevision = Math.max(1, currentRevision) + 1;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (changesDiff.length === 0) {
      setLocalError("No parameter changes detected compared to the active Master Plan.");
      return;
    }
    if (reason.trim().length < 5) {
      setLocalError("Change reason must be at least 5 characters.");
      return;
    }
    if (!authPin.trim()) {
      setLocalError("Daily Internal Auth Key (PIN) is required for SPV+ authorization.");
      pinInputRef.current?.focus();
      return;
    }

    await onSubmitPco({
      pco_category: category,
      pco_reason: reason.trim(),
      auth_pin: authPin.trim(),
    });
  };

  const displayError = localError || errorMessage;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="2xl"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center shrink-0">
            <FileDiff className="w-5 h-5 text-amber-700 dark:text-amber-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-stone-900 dark:text-stone-100 leading-tight">
              Authorize Planning Change Order (PCO)
            </h3>
            <p className="text-[11px] text-stone-500 dark:text-stone-400 font-mono mt-0.5">
              {projectCode} · Rev {currentRevision} → Rev {nextRevision} · SPV Up Only
            </p>
          </div>
        </div>
      }
      contentClassName="p-0 border-t border-stone-200 dark:border-stone-800"
    >
      <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
        {/* Project Context Summary */}
        <div className="px-4 py-3 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
              Target Master Plan
            </span>
            <span className="font-bold text-stone-900 dark:text-stone-100">
              {projectCode} · {projectName}
            </span>
          </div>
          <div className="font-mono text-xs font-bold text-amber-800 dark:text-amber-300 tabular-nums">
            Rev {currentRevision} → Rev {nextRevision} ({changesDiff.length} change{changesDiff.length === 1 ? "" : "s"})
          </div>
        </div>

        {/* Live Before -> After Diff Table */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-600 dark:text-stone-400">
              Parameter Changes Diff ({changesDiff.length})
            </span>
            <span className="text-[11px] font-mono text-stone-400">
              Immutable Audit Snapshot
            </span>
          </div>
          <div className="border border-stone-200 dark:border-stone-800 rounded-xl overflow-hidden">
            <Table unbordered compact>
              <TableHeader>
                <TableRow hoverable={false}>
                  <TableHead>Parameter / Process</TableHead>
                  <TableHead>Before (Rev {currentRevision})</TableHead>
                  <TableHead className="w-6 text-center">&nbsp;</TableHead>
                  <TableHead>After (Rev {nextRevision})</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {changesDiff.length === 0 ? (
                  <TableEmpty colSpan={4} message="No parameter changes detected." />
                ) : (
                  changesDiff.map((diff, idx) => (
                    <TableRow key={`${diff.field}-${diff.process_id || idx}`}>
                      <TableCell className="font-semibold text-stone-800 dark:text-stone-200">
                        {diff.label}
                      </TableCell>
                      <TableCell className="font-mono tabular-nums text-stone-500 dark:text-stone-400 line-through">
                        {diff.before}
                      </TableCell>
                      <TableCell className="px-1 text-center text-stone-400">
                        <ArrowRight className="w-3 h-3 inline" />
                      </TableCell>
                      <TableCell className="font-mono tabular-nums font-bold text-amber-800 dark:text-amber-300">
                        {diff.after}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Downstream Impact Preview */}
        <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-900 border border-stone-200 dark:border-stone-800 space-y-2 text-xs">
          <div className="font-bold text-stone-800 dark:text-stone-200 text-[11px] uppercase tracking-wider">
            Downstream Execution &amp; Procurement Impact
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] text-stone-600 dark:text-stone-300">
            <div className="flex items-start gap-2">
              <Boxes className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                {protectedWotsCount > 0 ? (
                  <>
                    <strong className="font-mono text-stone-900 dark:text-stone-100">{protectedWotsCount}</strong> active/completed WOT{" "}
                    <strong>protected</strong>;{" "}
                    <strong className="font-mono text-stone-900 dark:text-stone-100">{unstartedWotsCount}</strong> pending WOT will recalculate to new routing.
                  </>
                ) : (
                  <>
                    No running WOTs. All{" "}
                    <strong className="font-mono text-stone-900 dark:text-stone-100">{unstartedWotsCount}</strong> pending WOTs will sync to updated parameters.
                  </>
                )}
              </span>
            </div>
            <div className="flex items-start gap-2">
              <Truck className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {hasActiveProcPlan ? (
                  <>
                    <strong className="font-mono">PLANNED</strong> waves in{" "}
                    <strong className="font-mono text-stone-900 dark:text-stone-100">{procPlanCode || "Procurement Plan"}</strong> auto-sync; ordered waves flag drift alerts.
                  </>
                ) : (
                  <>No active Procurement Wave Plan impacted.</>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* PCO Category & Reason */}
        <div className="grid grid-cols-1 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-stone-800 dark:text-stone-200 block">
              PCO Category <span className="text-rose-600">*</span>
            </label>
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={isSubmitting}
              className="text-xs font-semibold"
            >
              {PCO_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-stone-800 dark:text-stone-200 block">
              Change Reason / Justification <span className="text-rose-600">*</span>
            </label>
            <textarea
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={isSubmitting}
              placeholder="Describe the operational reason for this Master Plan revision (e.g., Wave 1 arrival shift, parallel CNC-02 allocation)..."
              className="w-full rounded-xl border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3 py-2 text-xs text-stone-900 dark:text-stone-100 focus:outline-stone-900 dark:focus:outline-stone-400"
              required
            />
          </div>
        </div>

        {/* Daily Auth PIN Box (SPV Up) */}
        <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs">
              <div className="font-bold text-amber-950 dark:text-amber-200">
                SPV+ Digital Authorization (Daily Internal Auth Key)
              </div>
              <p className="text-amber-900/80 dark:text-amber-300/80 text-[11px] mt-0.5">
                Authorizing logs this PCO permanently and re-locks Setup &amp; Master at Rev {nextRevision}.
              </p>
            </div>
          </div>
          <input
            ref={pinInputRef}
            type="password"
            value={authPin}
            onChange={(e) => setAuthPin(e.target.value)}
            disabled={isSubmitting}
            autoComplete="off"
            placeholder="Enter Daily Internal Auth Key (PIN)..."
            className="w-full rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-stone-950 px-3 py-2 text-sm font-mono tracking-widest text-stone-900 dark:text-stone-100 focus:outline-amber-700"
            required
          />
        </div>

        {displayError && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{displayError}</span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-stone-200 dark:border-stone-800">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-10 px-4 text-xs font-semibold"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isSubmitting || changesDiff.length === 0}
            isLoading={isSubmitting}
            className={cn(
              "h-10 px-5 text-xs font-bold text-white rounded-xl inline-flex items-center gap-2",
              "bg-amber-700 hover:bg-amber-800"
            )}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Authorize PCO &amp; Re-Lock (Rev {nextRevision})</span>
          </Button>
        </div>
      </form>
    </Modal>
  );
};
