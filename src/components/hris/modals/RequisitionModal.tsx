import React from "react";
import { Modal } from "@/components/ui/Modal";
import { CurrencyInput } from "@/components/ui/CurrencyInput";
import { Button } from "@/components/ui/Button";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/Table";
import {
  DollarSign,
  TrendingDown,
  CheckCircle2,
  RefreshCw,
  UserCheck,
  CalendarDays,
  Clock,
  MapPin,
  FileText,
  X,
  Save,
  Send,
  AlertTriangle,
  Utensils,
} from "lucide-react";
import { formatRupiah } from "@/utils/format";

interface PayrollRequisitionModalProps {
  isOpen: boolean;
  onClose: () => void;
  prqEditingId: string | null;
  prqDetails: any[];
  prqRulesetStatus?: "VERIFIED" | "RULESET_INCOMPLETE" | string;
  prqRulesetErrors?: string[];
  prqMonth: number;
  prqYear: number;
  isPreparingPrq: boolean;
  users: any[];
  handleUpdatePrqItem: (idx: number, field: string, val: number) => void;
  prqNotes: string;
  setPrqNotes: (val: string) => void;
  isSavingPrq: boolean;
  handleSavePayrollRequisition: (submitToFinance: boolean) => void;
  handleRequestSubmitPrq: () => void;
}

export const PayrollRequisitionModal: React.FC<PayrollRequisitionModalProps> = ({
  isOpen,
  onClose,
  prqEditingId,
  prqDetails,
  prqRulesetStatus = "VERIFIED",
  prqRulesetErrors = [],
  prqMonth,
  prqYear,
  isPreparingPrq,
  users,
  handleUpdatePrqItem,
  prqNotes,
  setPrqNotes,
  isSavingPrq,
  handleSavePayrollRequisition,
  handleRequestSubmitPrq,
}) => {
  const rowLevelErrors = (Array.isArray(prqDetails) ? prqDetails : []).flatMap((d: any) =>
    Array.isArray(d?.ruleset_errors) ? d.ruleset_errors : []
  );
  const combinedRulesetErrors = Array.from(
    new Set([...(Array.isArray(prqRulesetErrors) ? prqRulesetErrors : []), ...rowLevelErrors])
  ).filter(Boolean);
  const isRulesetIncomplete =
    prqRulesetStatus === "RULESET_INCOMPLETE" || combinedRulesetErrors.length > 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        prqEditingId
          ? "Edit HR Payroll Requisition (PRq)"
          : "Prepare HR Payroll Requisition (PRq)"
      }
      description="Structured packing list of HR expenditure breakdown before forwarding to Finance Division."
      maxWidth="7xl"
      uiTheme="hris"
      footer={
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 w-full">
          {isRulesetIncomplete ? (
            <span className="text-[11px] font-bold text-rose-600 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>Submission to Finance blocked: resolve RULESET_INCOMPLETE errors above first.</span>
            </span>
          ) : (
            <span className="text-[11px] font-bold text-stone-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Live calculations auto-updated upon field change.</span>
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto justify-end">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>

            <Button
              type="button"
              variant="warning"
              size="sm"
              disabled={isSavingPrq || prqDetails.length === 0}
              onClick={() => handleSavePayrollRequisition(false)}
            >
              Save Draft
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="submit_prq_finance_button"
              disabled={isSavingPrq || prqDetails.length === 0 || isRulesetIncomplete}
              onClick={handleRequestSubmitPrq}
              leftIcon={<Send className="w-3.5 h-3.5" />}
            >
              {isSavingPrq ? "Submitting..." : "Submit Requisition to Finance"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-6 text-left">
        {/* COMPACT PERIOD HEADER */}
        <div className="bg-stone-50/90 px-5 py-3.5 rounded-2xl border border-stone-200/90 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div className="flex items-center gap-2.5">
            <span className="px-2.5 py-0.5 bg-stone-200 text-stone-800 text-[10px] font-black uppercase tracking-widest rounded-full">
              HR Requisition Engine
            </span>
            <span className="text-xs font-extrabold text-stone-700">
              {prqDetails.length} Active Records • Net:{" "}
              {formatRupiah(
                prqDetails.reduce(
                  (sum, item) => sum + Number(item.net_pay || 0),
                  0
                )
              )}
            </span>
          </div>

          <div className="px-3.5 py-1.5 bg-white rounded-xl border border-stone-200 flex items-center gap-2 text-stone-700 text-xs font-extrabold">
            <span className="text-[10px] font-black uppercase tracking-wider text-stone-400">
              Period:
            </span>
            <span className="text-stone-900">
              {[
                "January",
                "February",
                "March",
                "April",
                "May",
                "June",
                "July",
                "August",
                "September",
                "October",
                "November",
                "December",
              ][prqMonth - 1]}{" "}
              {prqYear}
            </span>
          </div>
        </div>

        {/* RULESET_INCOMPLETE BLOCKING BANNER */}
        {isRulesetIncomplete && (
          <div
            data-testid="ruleset_incomplete_alert"
            className="bg-rose-50 border border-rose-300 rounded-2xl p-4 space-y-2 text-xs"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 font-extrabold text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>RULESET_INCOMPLETE — Submission to Finance Disabled</span>
              </div>
              <span className="px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 font-mono text-[10px] font-bold">
                {combinedRulesetErrors.length} Blocking Rule(s)
              </span>
            </div>
            <p className="text-rose-800">
              Employee tax/salary master rulesets (PTKP status, workday pattern, or attendance database connection) must be complete before Finance disbursement conversion. You can save as Draft while fixing the items below:
            </p>
            <ul className="list-disc pl-5 space-y-0.5 font-mono text-[11px] text-rose-800">
              {combinedRulesetErrors.slice(0, 8).map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        {/* MATRIX TABLE */}
        {isPreparingPrq ? (
          <div className="py-16 text-center text-stone-500 font-bold text-sm bg-stone-50 rounded-3xl border border-stone-200 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-8 h-8 text-stone-800 animate-spin" />
            <p className="text-stone-700 font-extrabold text-base">
              Calculating Attendance & Payroll Components...
            </p>
            <p className="text-stone-400 text-xs">
              Aggregating master salaries, attendance logs, and allowances.
            </p>
          </div>
        ) : prqDetails.length === 0 ? (
          <div className="py-16 text-center text-stone-400 font-bold text-sm bg-stone-50 rounded-3xl border border-dashed border-stone-200">
            No active employee records to process for this period.
          </div>
        ) : (
          <div className="bg-white border border-stone-200/80 rounded-3xl overflow-hidden shadow-sm">
            <div className="px-6 py-3 bg-stone-100/70 border-b border-stone-200 flex justify-between items-center text-xs font-black uppercase tracking-wider text-stone-600">
              <span className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-stone-500" />
                <span>Employee Payroll Breakdown Matrix</span>
              </span>
              <span className="text-[10px] font-bold text-stone-400">
                4-Stage Overtime Reconciliation &amp; PP 35/2021 Compliance
              </span>
            </div>

            <Table unbordered className="min-w-[1380px]">
              <TableHeader className="sticky top-0 z-10 shadow-xs">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-6 min-w-[180px]">Staff Member</TableHead>
                  <TableHead className="min-w-[130px]">Base Salary</TableHead>
                  <TableHead className="min-w-[140px]">Attendance Days</TableHead>
                  <TableHead className="min-w-[95px]">Planned OT</TableHead>
                  <TableHead className="min-w-[105px]">Confirmed OWO</TableHead>
                  <TableHead className="min-w-[105px]">Observed Att.</TableHead>
                  <TableHead className="min-w-[165px]">Verified Payable &amp; Meal</TableHead>
                  <TableHead className="min-w-[130px]">Travel Allowance</TableHead>
                  <TableHead className="min-w-[130px]">Reimbursement</TableHead>
                  <TableHead className="min-w-[130px]">Insurance & Tax</TableHead>
                  <TableHead className="pr-6 text-right min-w-[150px]">
                    Net Take-Home Pay
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                  {(Array.isArray(prqDetails) ? prqDetails : []).map(
                    (item: any, idx: number) => {
                      const gross = Number(item.gross_pay || 0);
                      const net = Number(item.net_pay || 0);
                      const empUsername =
                        item.employee_username || item.username || "";
                      const matchedUser = (users || []).find(
                        (u: any) =>
                          u.username?.toLowerCase() ===
                          empUsername.toLowerCase()
                      );
                      const empName =
                        item.employee_name ||
                        matchedUser?.name ||
                        item.name ||
                        empUsername ||
                        "Employee";
                      const empDept =
                        item.department ||
                        matchedUser?.role ||
                        item.role ||
                        "Staff";

                      return (
                        <TableRow key={empUsername || idx}>
                          <TableCell className="pl-6">
                            <div className="flex items-center gap-3">
                              <div className="w-8 h-8 rounded-full bg-stone-100 text-stone-800 font-black text-xs flex items-center justify-center border border-stone-200 uppercase shrink-0">
                                {empName.slice(0, 2)}
                              </div>
                              <div>
                                <div className="font-extrabold text-stone-900">
                                  {empName}
                                </div>
                                <div className="text-[10px] text-stone-400 font-medium flex items-center gap-1.5 flex-wrap mt-0.5">
                                  <span>@{empUsername} • {empDept}</span>
                                  {item.cost_category === "DIRECT_LABOR" ? (
                                    <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 font-black text-[9px] rounded-md tracking-wider">
                                      COGS Direct Labor
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 bg-stone-100 text-stone-600 font-bold text-[9px] rounded-md">
                                      OPEX
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </TableCell>

                          {/* Base Salary */}
                          <TableCell>
                            <div className="font-mono tabular-nums font-black text-stone-900 text-xs">
                              {formatRupiah(item.basic_salary)}
                            </div>
                            <span className="text-[9px] font-extrabold text-stone-500 bg-stone-100 px-2 py-0.5 rounded-full inline-block mt-1 uppercase tracking-wider">
                              Master Rate
                            </span>
                          </TableCell>

                          {/* Attendance Days */}
                          <TableCell>
                            <div className="text-[11px] font-mono tabular-nums font-extrabold text-stone-700 bg-stone-100 border border-stone-200 px-2.5 py-1.5 rounded-xl inline-flex items-center gap-1.5 shadow-2xs">
                              <CalendarDays className="w-3.5 h-3.5 text-stone-700" />
                              <span>
                                {item.present_days ?? 22} /{" "}
                                {item.working_days || 22} Days
                              </span>
                            </div>
                            {(Number(item.unpaid_leave_days) > 0 ||
                              Number(item.paid_leave_days) > 0) && (
                              <div className="text-[9px] font-bold text-stone-500 mt-1 flex flex-wrap gap-1">
                                {Number(item.paid_leave_days) > 0 && (
                                  <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                    Paid Leave: {item.paid_leave_days}d
                                  </span>
                                )}
                                {Number(item.unpaid_leave_days) > 0 && (
                                  <span className="px-1.5 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 rounded">
                                    Unpaid/Excess: {item.unpaid_leave_days}d
                                  </span>
                                )}
                              </div>
                            )}
                          </TableCell>

                          {/* 1. Planned OT (OWO Issued) */}
                          <TableCell>
                            <div className="font-mono tabular-nums text-xs font-bold text-stone-700">
                              {((Number(item.planned_ot_minutes || 0)) / 60).toFixed(1)}h
                            </div>
                            <div className="text-[10px] font-mono text-stone-400">
                              {Number(item.planned_ot_minutes || 0)}m
                            </div>
                          </TableCell>

                          {/* 2. Confirmed OWO (Worker HRIS Consent) */}
                          <TableCell>
                            <div className="font-mono tabular-nums text-xs font-bold text-emerald-700">
                              {((Number(item.confirmed_owo_minutes || 0)) / 60).toFixed(1)}h
                            </div>
                            <div className="text-[10px] font-mono text-stone-400">
                              {Number(item.confirmed_owo_minutes || 0)}m consented
                            </div>
                          </TableCell>

                          {/* 3. Observed Attendance */}
                          <TableCell>
                            <div className="font-mono tabular-nums text-xs font-bold text-stone-800">
                              {((Number(item.observed_attendance_minutes || 0)) / 60).toFixed(1)}h
                            </div>
                            <div className="text-[10px] font-mono text-stone-400">
                              {Number(item.observed_attendance_minutes || 0)}m logged
                            </div>
                          </TableCell>

                          {/* 4. Verified Payable & PP 35/2021 Meal Compliance */}
                          <TableCell>
                            <div className="text-[10px] font-bold text-stone-700 mb-1 flex items-center gap-1.5 flex-wrap font-mono tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 text-stone-500" />
                                {item.verified_payable_minutes !== undefined
                                  ? `${(Number(item.verified_payable_minutes) / 60).toFixed(1)}h (${item.verified_payable_minutes}m)`
                                  : `${item.overtime_hours || 0}h`}
                              </span>
                              {(Number(item.meal_facility_days || 0) > 0 || item.meal_compliance_alert) && (
                                <span
                                  title="PP 35/2021 mandates employer meal & drink facility for daily overtime >= 4 hours"
                                  className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-sans font-bold inline-flex items-center gap-1"
                                >
                                  <Utensils className="w-2.5 h-2.5" />
                                  &gt;=4h Meal ({item.meal_facility_days || 1}d)
                                </span>
                              )}
                            </div>
                            <CurrencyInput
                              placeholder="Overtime Pay"
                              value={item.overtime_pay || 0}
                              onChange={(val) =>
                                handleUpdatePrqItem(idx, "overtime_pay", val)
                              }
                              prefix="Rp "
                            />
                          </TableCell>

                          {/* Travel */}
                          <TableCell>
                            <div className="text-[10px] font-bold text-stone-500 mb-1 flex items-center gap-1 font-mono tabular-nums">
                              <MapPin className="w-3 h-3 text-stone-400" />
                              <span>{item.travel_days || 0} Days</span>
                            </div>
                            <CurrencyInput
                              placeholder="Travel Pay"
                              value={item.travel_allowance || 0}
                              onChange={(val) =>
                                handleUpdatePrqItem(
                                  idx,
                                  "travel_allowance",
                                  val
                                )
                              }
                              prefix="Rp "
                            />
                          </TableCell>

                          {/* Reimbursement */}
                          <TableCell>
                            <div className="text-[10px] font-bold text-stone-400 mb-1">
                              Expense Claim
                            </div>
                            <CurrencyInput
                              placeholder="Reimbursement"
                              value={item.reimbursement_amount || 0}
                              onChange={(val) =>
                                handleUpdatePrqItem(
                                  idx,
                                  "reimbursement_amount",
                                  val
                                )
                              }
                              prefix="Rp "
                            />
                          </TableCell>

                          {/* Deductions */}
                          <TableCell className="text-[10px]">
                            <div className="text-stone-600 font-mono tabular-nums font-bold">
                              Social/Health Ins: {formatRupiah(item.bpjs_deduction)}
                            </div>
                            <div className="text-stone-600 font-mono tabular-nums font-bold mt-0.5">
                              Income Tax: {formatRupiah(item.pph21_deduction)}
                            </div>
                            {Number(item.absence_deduction) > 0 && (
                              <div className="text-rose-600 font-mono tabular-nums font-bold mt-0.5">
                                Unpaid Leave: -{formatRupiah(item.absence_deduction)}
                              </div>
                            )}
                          </TableCell>

                          {/* Take Home Pay */}
                          <TableCell className="pr-6 text-right">
                            <div className="text-sm font-mono tabular-nums font-black text-stone-900 bg-stone-50 px-2.5 py-1 rounded-xl inline-block border border-stone-200">
                              {formatRupiah(net)}
                            </div>
                            <div className="text-[9px] text-stone-400 font-mono tabular-nums mt-1">
                              Gross: {formatRupiah(gross)}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    }
                  )}
                </TableBody>
              </Table>
          </div>
        )}

        {/* HR EXECUTIVE JUSTIFICATION & NOTES */}
        <div className="bg-stone-50 p-5 rounded-3xl border border-stone-200/80 space-y-2">
          <label className="text-[10px] font-black text-stone-500 uppercase tracking-widest flex items-center gap-2">
            <FileText className="w-4 h-4 text-stone-600" />
            <span>
              HR Executive Justification & Notes for Finance (Packing List
              Notes)
            </span>
          </label>
          <textarea
            rows={2}
            value={prqNotes}
            onChange={(e) => setPrqNotes(e.target.value)}
            placeholder="Provide context for Finance review (e.g. Overtime adjustments for production rush, travel expenses for out-of-town project)..."
            className="w-full px-4 py-3 bg-white border border-stone-200 rounded-2xl text-xs font-bold text-stone-800 focus:ring-2 focus:ring-stone-200 focus:border-stone-400 outline-none resize-none transition-all"
          />
        </div>

      </div>
    </Modal>
  );
};
