import React, { useState, useEffect } from "react";
import { AlertTriangle, RefreshCw, PlusCircle, ShieldCheck, Coins } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { formatIDR } from "@/utils/format";

interface SettlePayrollModalProps {
  payroll: any | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirmSettle: (pin: string, failedUsernames: string[]) => void;
}

export const SettlePayrollModal: React.FC<SettlePayrollModalProps> = ({
  payroll,
  isSubmitting,
  onClose,
  onConfirmSettle,
}) => {
  const [pin, setPin] = useState("");
  const [failedUsers, setFailedUsers] = useState<string[]>([]);

  const details: any[] = React.useMemo(() => {
    if (!payroll) return [];
    if (Array.isArray(payroll.details)) return payroll.details;
    if (typeof payroll.details_json === "string") {
      try {
        const parsed = JSON.parse(payroll.details_json);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }, [payroll]);

  useEffect(() => {
    setPin("");
    setFailedUsers([]);
  }, [payroll?.id]);

  if (!payroll) return null;

  const toggleFailedUser = (uname: string) => {
    setFailedUsers((prev) =>
      prev.includes(uname) ? prev.filter((u) => u !== uname) : [...prev, uname],
    );
  };

  const settledTotal = details
    .filter((d) => {
      const uname = String(d.username || d.employee_username || "").trim();
      return !failedUsers.includes(uname);
    })
    .reduce((s, d) => s + Number(d.net_pay || 0), 0);

  return (
    <Modal
      isOpen={!!payroll}
      onClose={onClose}
      title={`Disburse Payroll — ${payroll.period_name || payroll.id}`}
      description="Confirm bank transfer settlement or mark bounced employee transfers for PARTIALLY_PAID partial settlement."
      maxWidth="2xl"
    >
      <div className="space-y-4 text-xs">
        <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
              Disbursement Order
            </div>
            <div className="font-mono font-bold text-stone-900 mt-0.5">
              {payroll.voucher_number || payroll.id}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
              Settling Now
            </div>
            <div className="text-base font-mono font-black text-emerald-700 tabular-nums">
              {formatIDR(details.length > 0 ? settledTotal : payroll.total_amount)}
            </div>
          </div>
        </div>

        {details.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-stone-700">
                Flag Bank-Rejected Transfers (Optional · Triggers PARTIALLY_PAID)
              </span>
              <span className="text-[11px] font-mono text-stone-500">
                {failedUsers.length} failed selected
              </span>
            </div>
            <div className="max-h-48 overflow-y-auto border border-stone-200 rounded-xl divide-y divide-stone-100 bg-white">
              {details.map((d: any, idx: number) => {
                const uname = String(d.username || d.employee_username || "").trim();
                const empName = d.employee_name || d.name || uname || `Employee #${idx + 1}`;
                const isFailed = failedUsers.includes(uname);
                return (
                  <label
                    key={`${uname}-${idx}`}
                    className="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-stone-50"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isFailed}
                        onChange={() => toggleFailedUser(uname)}
                        className="rounded border-stone-300"
                      />
                      <div>
                        <span className="font-bold text-stone-900">{empName}</span>
                        <span className="ml-1.5 font-mono text-[11px] text-stone-400">
                          @{uname}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {isFailed && (
                        <Badge variant="danger" size="sm">
                          BANK FAILED
                        </Badge>
                      )}
                      <span className="font-mono font-bold text-stone-800 tabular-nums">
                        {formatIDR(d.net_pay || 0)}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <Input
            label="6-Digit Daily Auth PIN *"
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="Enter 6-digit PIN"
            className="font-mono text-center tracking-[0.4em]"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="success"
            size="sm"
            isLoading={isSubmitting}
            disabled={!/^\d{6}$/.test(pin)}
            leftIcon={<Coins className="w-4 h-4" />}
            data-testid="confirm_settle_payroll_button"
            onClick={() => onConfirmSettle(pin, failedUsers)}
          >
            {failedUsers.length > 0
              ? `Settle Partial (${details.length - failedUsers.length}/${details.length})`
              : "Authorize & Settle All"}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

interface RetryFailedTransfersModalProps {
  payroll: any | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirmRetry: (runId: string, pin: string) => void;
}

export const RetryFailedTransfersModal: React.FC<RetryFailedTransfersModalProps> = ({
  payroll,
  isSubmitting,
  onClose,
  onConfirmRetry,
}) => {
  const [pin, setPin] = useState("");

  useEffect(() => {
    setPin("");
  }, [payroll?.id]);

  if (!payroll || !payroll.payroll_run) return null;

  const failedList: string[] = payroll.payroll_run.failed_usernames || [];

  return (
    <Modal
      isOpen={!!payroll}
      onClose={onClose}
      title={`Retry Failed Bank Transfers — ${payroll.payroll_run.run_number}`}
      description="Disburses only FAILED payroll earning lines without re-paying already settled employees."
      maxWidth="lg"
    >
      <div className="space-y-4 text-xs">
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
          <div className="font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{failedList.length} Failed Employee Transfer(s) Pending Retry</span>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {failedList.map((u) => (
              <span
                key={u}
                className="px-2 py-0.5 rounded bg-white border border-amber-300 font-mono text-[11px] font-bold text-amber-900"
              >
                @{u}
              </span>
            ))}
          </div>
        </div>

        <Input
          label="6-Digit Daily Auth PIN *"
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="Enter 6-digit PIN"
          className="font-mono text-center tracking-[0.4em]"
        />

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            disabled={!/^\d{6}$/.test(pin) || failedList.length === 0}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            data-testid="confirm_retry_failed_button"
            onClick={() => onConfirmRetry(payroll.payroll_run.id, pin)}
          >
            Retry Failed Bank Transfers
          </Button>
        </div>
      </div>
    </Modal>
  );
};

interface AdjustmentRunModalProps {
  payroll: any | null;
  isSubmitting: boolean;
  onClose: () => void;
  onConfirmAdjustment: (payload: {
    runId: string;
    pin: string;
    employee_username: string;
    component_code: string;
    component_name: string;
    delta_amount: number;
    reason: string;
  }) => void;
}

export const AdjustmentRunModal: React.FC<AdjustmentRunModalProps> = ({
  payroll,
  isSubmitting,
  onClose,
  onConfirmAdjustment,
}) => {
  const details: any[] = React.useMemo(() => {
    if (!payroll) return [];
    if (Array.isArray(payroll.details)) return payroll.details;
    if (typeof payroll.details_json === "string") {
      try {
        const parsed = JSON.parse(payroll.details_json);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }, [payroll]);

  const employeeOptions = React.useMemo(() => {
    const names = new Set<string>();
    for (const d of details) {
      const u = String(d.username || d.employee_username || "").trim();
      if (u) names.add(u);
    }
    for (const u of payroll?.payroll_run?.settled_usernames || []) {
      if (u) names.add(u);
    }
    return Array.from(names);
  }, [details, payroll]);

  const [employeeUsername, setEmployeeUsername] = useState("");
  const [componentCode, setComponentCode] = useState("OVERTIME_RETRO");
  const [componentName, setComponentName] = useState("Retroactive Overtime / Payroll Adjustment");
  const [deltaAmount, setDeltaAmount] = useState("");
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState("");

  useEffect(() => {
    setEmployeeUsername(employeeOptions[0] || "");
    setComponentCode("OVERTIME_RETRO");
    setComponentName("Retroactive Overtime / Payroll Adjustment");
    setDeltaAmount("");
    setReason("");
    setPin("");
  }, [payroll?.id, employeeOptions.join(",")]);

  if (!payroll || !payroll.payroll_run) return null;

  const adjRuns: any[] = Array.isArray(payroll.adjustment_runs) ? payroll.adjustment_runs : [];
  const parsedDelta = Number(deltaAmount || 0);

  return (
    <Modal
      isOpen={!!payroll}
      onClose={onClose}
      title={`Post-Payment Adjustment Run — ${payroll.payroll_run.run_number}`}
      description="Issues an immutable PRUN-ADJ delta run and delta HR payslip (never mutates original paid payslips)."
      maxWidth="2xl"
    >
      <div className="space-y-4 text-xs">
        {adjRuns.length > 0 && (
          <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
              Existing Adjustment Runs ({adjRuns.length})
            </div>
            <div className="space-y-1 max-h-28 overflow-y-auto">
              {adjRuns.map((ar: any) => (
                <div
                  key={ar.id}
                  className="flex items-center justify-between text-[11px] font-mono bg-white px-2.5 py-1 rounded border border-stone-200"
                >
                  <span className="font-bold text-stone-800">{ar.run_number}</span>
                  <span className="text-emerald-700 font-bold tabular-nums">
                    Delta: {formatIDR(ar.total_net || 0)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-bold text-stone-700 block mb-1">
              Employee Username *
            </label>
            {employeeOptions.length > 0 ? (
              <select
                value={employeeUsername}
                onChange={(e) => setEmployeeUsername(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-mono font-bold text-stone-900"
              >
                {employeeOptions.map((u) => (
                  <option key={u} value={u}>
                    @{u}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                value={employeeUsername}
                onChange={(e) => setEmployeeUsername(e.target.value)}
                placeholder="employee username"
              />
            )}
          </div>

          <div>
            <Input
              label="Delta Amount (IDR, + or -) *"
              type="number"
              value={deltaAmount}
              onChange={(e) => setDeltaAmount(e.target.value)}
              placeholder="e.g. 250000 or -50000"
              className="font-mono font-bold"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Component Code"
            value={componentCode}
            onChange={(e) => setComponentCode(e.target.value)}
          />
          <Input
            label="Component Name *"
            value={componentName}
            onChange={(e) => setComponentName(e.target.value)}
          />
        </div>

        <Input
          label="Adjustment Audit Reason *"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Late OWO verification retro payment for March overtime"
        />

        <Input
          label="6-Digit Daily Auth PIN *"
          type="password"
          inputMode="numeric"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="Enter 6-digit PIN"
          className="font-mono text-center tracking-[0.4em]"
        />

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            disabled={
              !employeeUsername.trim() ||
              !componentName.trim() ||
              !reason.trim() ||
              parsedDelta === 0 ||
              !/^\d{6}$/.test(pin)
            }
            leftIcon={<PlusCircle className="w-3.5 h-3.5" />}
            data-testid="confirm_adjustment_run_button"
            onClick={() =>
              onConfirmAdjustment({
                runId: payroll.payroll_run.id,
                pin,
                employee_username: employeeUsername.trim(),
                component_code: componentCode.trim() || "ADJUSTMENT_DELTA",
                component_name: componentName.trim(),
                delta_amount: parsedDelta,
                reason: reason.trim(),
              })
            }
          >
            Issue Adjustment Run
          </Button>
        </div>
      </div>
    </Modal>
  );
};
