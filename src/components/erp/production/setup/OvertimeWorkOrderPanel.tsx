import React, { useState, useEffect, useCallback } from "react";
import {
  Clock,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Plus,
  Send,
  ShieldCheck,
  Users,
  Cpu,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "@/utils/api";
import { useToast } from "@/contexts/ToastContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { cn } from "@/utils/format";

interface OvertimeWorkOrderPanelProps {
  projectId: string;
  user: any;
  stations?: any[];
  activeMachines?: any[];
}

export const OvertimeWorkOrderPanel: React.FC<OvertimeWorkOrderPanelProps> = ({
  projectId,
  user,
  stations = [],
  activeMachines = [],
}) => {
  const { showToast } = useToast();
  const [summary, setSummary] = useState<any | null>(null);
  const [manpowerList, setManpowerList] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Create form state
  const [orderType, setOrderType] = useState<"WEEKLY" | "URGENT">("WEEKLY");
  const [shiftDate, setShiftDate] = useState(() => {
    const d = new Date(Date.now() + 3 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [startTimeWib, setStartTimeWib] = useState("17:00");
  const [endTimeWib, setEndTimeWib] = useState("20:00");
  const [breakMinutes, setBreakMinutes] = useState(0);
  const [dayClass, setDayClass] = useState<
    "REGULAR_WORKDAY" | "WEEKLY_REST" | "PUBLIC_HOLIDAY" | "SHORT_DAY_HOLIDAY"
  >("REGULAR_WORKDAY");
  const [selectedWorkers, setSelectedWorkers] = useState<string[]>([]);
  const [selectedMachineId, setSelectedMachineId] = useState("");
  const [selectedStationId, setSelectedStationId] = useState("");
  const [reason, setReason] = useState("");

  const fetchOwoSummary = useCallback(async () => {
    if (!projectId) return;
    setIsLoading(true);
    try {
      const [owoRes, mpRes] = await Promise.all([
        apiFetch(`/api/production/projects/${projectId}/overtime-orders`, {}, user?.username),
        apiFetch(`/api/production/manpower?limit=200`, {}, user?.username),
      ]);
      if (owoRes.ok && owoRes.data) {
        setSummary(owoRes.data);
      }
      if (mpRes.ok) {
        const rows = Array.isArray(mpRes.data)
          ? mpRes.data
          : Array.isArray(mpRes.data?.data)
            ? mpRes.data.data
            : [];
        setManpowerList(rows);
      }
    } catch {
      // non-blocking
    } finally {
      setIsLoading(false);
    }
  }, [projectId, user?.username]);

  useEffect(() => {
    fetchOwoSummary();
  }, [fetchOwoSummary]);

  const toggleWorker = (uname: string) => {
    setSelectedWorkers((prev) =>
      prev.includes(uname) ? prev.filter((u) => u !== uname) : [...prev, uname],
    );
  };

  const handleCreateOwo = async (issueImmediately: boolean) => {
    if (!reason.trim()) {
      showToast("Overtime reason is required", "warning");
      return;
    }
    if (selectedWorkers.length === 0) {
      showToast("Select at least one operator for consent routing", "warning");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiFetch(
        "/api/production/overtime-orders",
        {
          method: "POST",
          body: JSON.stringify({
            project_id: projectId,
            order_type: orderType,
            reason: reason.trim(),
            issue_immediately: issueImmediately,
            allow_urgent_override: orderType === "URGENT",
            assignments: selectedWorkers.map((uname) => ({
              employee_username: uname,
              machine_id: selectedMachineId || null,
              station_id: selectedStationId || null,
              shift_date: shiftDate,
              start_time_wib: startTimeWib,
              end_time_wib: endTimeWib,
              break_minutes: Number(breakMinutes) || 0,
              day_classification: dayClass,
              is_mandatory_role: true,
            })),
          }),
        },
        user?.username,
      );

      if (res.ok) {
        showToast(
          issueImmediately
            ? `OWO ${res.data?.order?.owo_number} issued to worker HRIS inboxes`
            : `Draft OWO ${res.data?.order?.owo_number} saved`,
          "success",
        );
        setShowCreateForm(false);
        setReason("");
        setSelectedWorkers([]);
        fetchOwoSummary();
      } else {
        showToast(res.error || res.data?.error || "Failed to create OWO", "error");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOrderAction = async (
    orderId: string,
    action: "issue" | "commit" | "cancel",
  ) => {
    setActionBusyId(orderId);
    try {
      const res = await apiFetch(
        `/api/production/overtime-orders/${orderId}/${action}`,
        {
          method: "POST",
          body: JSON.stringify(action === "cancel" ? { reason: "Cancelled by Production" } : {}),
        },
        user?.username,
      );
      if (res.ok) {
        showToast(`OWO ${action} succeeded`, "success");
        fetchOwoSummary();
      } else {
        showToast(res.error || res.data?.error || `Failed to ${action} OWO`, "error");
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const orders: any[] = summary?.orders || [];

  return (
    <div className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-2xl p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-3">
        <div>
          <h3 className="text-xs font-bold text-stone-900 dark:text-stone-100 uppercase tracking-wider flex items-center gap-2">
            <Users className="w-4 h-4 text-stone-700 dark:text-stone-300" />
            <span>Overtime Work Orders (OWO) &amp; 3-Layer Capacity Governance</span>
          </h3>
          <p className="text-[11px] text-stone-500 dark:text-stone-400 mt-0.5">
            PP 35/2021 compliant overtime planning. Workers must digitally consent in HRIS before Proposed OT promotes to Committed OT.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={fetchOwoSummary}
            isLoading={isLoading}
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={() => setShowCreateForm((v) => !v)}
            data-testid="owo_new_button"
          >
            <Plus className="w-3.5 h-3.5 mr-1.5" />
            New OWO
          </Button>
        </div>
      </div>

      {/* 3-Layer Capacity Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
        <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-200 dark:border-stone-800">
          <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-stone-500">
            Layer 1 · BASE Capacity
          </div>
          <div className="text-base font-bold text-stone-900 dark:text-stone-100 mt-1">
            {summary?.base_shift_hours ?? 8}h / day
          </div>
          <div className="text-[10px] font-sans text-stone-500 mt-0.5">
            Protected regular shift baseline
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
          <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
            Layer 2 · PROPOSED_OT (Pending Consent)
          </div>
          <div className="text-base font-bold text-amber-900 dark:text-amber-200 mt-1">
            {summary?.proposed_ot_man_hours ?? 0} man-h · {summary?.proposed_ot_machine_hours ?? 0} machine-h
          </div>
          <div className="text-[10px] font-sans text-amber-700 dark:text-amber-400 mt-0.5">
            Not counted in committed schedule until consented
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800">
          <div className="text-[10px] font-sans font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
            Layer 3 · COMMITTED_OT (Consented)
          </div>
          <div className="text-base font-bold text-emerald-900 dark:text-emerald-200 mt-1">
            {summary?.committed_ot_man_hours ?? 0} man-h · {summary?.committed_ot_machine_hours ?? 0} machine-h
          </div>
          <div className="text-[10px] font-sans text-emerald-700 dark:text-emerald-400 mt-0.5">
            Verified HRIS consent &amp; scheduler-active
          </div>
        </div>
      </div>

      {/* Create OWO Inline Form */}
      {showCreateForm && (
        <div className="p-4 rounded-xl bg-stone-50 dark:bg-stone-950 border border-stone-300 dark:border-stone-700 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Order Type</label>
              <Select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as "WEEKLY" | "URGENT")}
              >
                <option value="WEEKLY">WEEKLY Plan (Outside 48h lock)</option>
                <option value="URGENT">URGENT Exception (1–3 Days)</option>
              </Select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Shift Date</label>
              <Input type="date" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold text-stone-600 block mb-1">Start (WIB)</label>
                <Input type="time" value={startTimeWib} onChange={(e) => setStartTimeWib(e.target.value)} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-stone-600 block mb-1">End (WIB)</label>
                <Input type="time" value={endTimeWib} onChange={(e) => setEndTimeWib(e.target.value)} />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Day Classification</label>
              <Select value={dayClass} onChange={(e) => setDayClass(e.target.value as any)}>
                <option value="REGULAR_WORKDAY">Regular Workday (Max 4h)</option>
                <option value="WEEKLY_REST">Weekly Rest Day</option>
                <option value="PUBLIC_HOLIDAY">Public Holiday</option>
                <option value="SHORT_DAY_HOLIDAY">6-Day Short Day Holiday</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Machine (Optional)</label>
              <Select value={selectedMachineId} onChange={(e) => setSelectedMachineId(e.target.value)}>
                <option value="">— No shared machine / Manual —</option>
                {activeMachines.map((m: any) => (
                  <option key={m.id} value={m.id}>
                    {m.item_code || m.id} · {m.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Station (Optional)</label>
              <Select value={selectedStationId} onChange={(e) => setSelectedStationId(e.target.value)}>
                <option value="">— Any station —</option>
                {stations.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.station_name || s.name || s.id}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-stone-600 block mb-1">Break Minutes</label>
              <Input
                type="number"
                min={0}
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(Number(e.target.value) || 0)}
              />
            </div>
          </div>

          <div className="text-xs">
            <label className="text-[11px] font-bold text-stone-600 block mb-1">
              Business Justification (Required)
            </label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Recover 3-hour CNC bottleneck to protect SPK dispatch wave"
            />
          </div>

          <div className="text-xs">
            <label className="text-[11px] font-bold text-stone-600 block mb-1.5">
              Assign Operators (Mandatory Digital Consent Required in HRIS)
            </label>
            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
              {manpowerList.map((mp: any) => {
                const uname = mp.user_username || mp.name;
                const active = selectedWorkers.includes(uname);
                return (
                  <button
                    key={mp.id}
                    type="button"
                    onClick={() => toggleWorker(uname)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer",
                      active
                        ? "bg-stone-900 text-white border-stone-900"
                        : "bg-white text-stone-700 border-stone-300 hover:bg-stone-100",
                    )}
                  >
                    {mp.name} ({uname})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowCreateForm(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => handleCreateOwo(false)}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isSubmitting}
              onClick={() => handleCreateOwo(true)}
            >
              <Send className="w-3.5 h-3.5 mr-1.5" />
              Issue to Worker HRIS Inbox
            </Button>
          </div>
        </div>
      )}

      {/* OWO List */}
      {orders.length === 0 ? (
        <div className="text-xs text-stone-500 font-mono">
          No Overtime Work Orders created for this project yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {orders.map((o: any) => {
            const cSum = o.consent_summary || {};
            const isBusy = actionBusyId === o.id;
            return (
              <div
                key={o.id}
                className="p-3.5 rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/60 dark:bg-stone-950/60 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-stone-900 dark:text-stone-100">
                      {o.owo_number} · Rev {o.revision}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase border bg-white text-stone-700 border-stone-300">
                      {o.order_type}
                    </span>
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded text-[10px] font-bold uppercase border",
                        o.status === "COMMITTED"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : o.status === "CANCELLED" || o.status === "SUPERSEDED"
                            ? "bg-stone-100 text-stone-500 border-stone-300"
                            : "bg-amber-50 text-amber-800 border-amber-200",
                      )}
                    >
                      {o.status}
                    </span>
                    <span className="font-mono text-stone-600">
                      <Cpu className="w-3 h-3 inline mr-1" />
                      {o.total_man_hours} man-h / {o.total_machine_hours} machine-h
                    </span>
                  </div>
                  <div className="text-stone-600 dark:text-stone-300">{o.reason}</div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-stone-500">
                    <span className="text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3 h-3 inline mr-1" />
                      Accepted: {cSum.accepted ?? 0}/{cSum.total ?? 0}
                    </span>
                    {cSum.declined > 0 && (
                      <span className="text-rose-700 font-semibold">
                        <XCircle className="w-3 h-3 inline mr-1" />
                        Declined: {cSum.declined}
                      </span>
                    )}
                    {cSum.mandatory_pending > 0 && (
                      <span className="text-amber-700 font-semibold">
                        <AlertTriangle className="w-3 h-3 inline mr-1" />
                        Mandatory Pending: {cSum.mandatory_pending}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {o.status === "DRAFT" && (
                    <Button
                      type="button"
                      size="xs"
                      variant="primary"
                      isLoading={isBusy}
                      onClick={() => handleOrderAction(o.id, "issue")}
                    >
                      <Send className="w-3 h-3 mr-1" />
                      Issue
                    </Button>
                  )}
                  {["ISSUED", "PARTIALLY_ACCEPTED", "CONFIRMED"].includes(o.status) && (
                    <Button
                      type="button"
                      size="xs"
                      variant="primary"
                      isLoading={isBusy}
                      disabled={Number(cSum.mandatory_pending || 0) > 0 || Number(cSum.accepted || 0) === 0}
                      title={
                        Number(cSum.mandatory_pending || 0) > 0
                          ? "Blocked until mandatory assigned workers digitally consent in HRIS"
                          : "Promote to COMMITTED_OT layer"
                      }
                      onClick={() => handleOrderAction(o.id, "commit")}
                    >
                      <ShieldCheck className="w-3 h-3 mr-1" />
                      Commit OT
                    </Button>
                  )}
                  {!["CANCELLED", "SUPERSEDED"].includes(o.status) && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      isLoading={isBusy}
                      onClick={() => handleOrderAction(o.id, "cancel")}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
