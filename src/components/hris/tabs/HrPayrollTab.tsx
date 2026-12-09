import React, { useState, useMemo } from "react";
import {
  DollarSign,
  Plus,
  FileText,
  Printer,
  Eye,
  Pencil,
  CheckCircle2,
  AlertCircle,
  Save,
  ShieldCheck,
  ReceiptText,
} from "lucide-react";
import { CurrencyInput } from "@/components/ui/CurrencyInput";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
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
import { formatRupiah } from "@/utils/format";
import {
  printOfficialPayslip,
  printPrqSummaryReport,
} from "@/utils/hrDocuments";
import { ClosingReminderBanner } from "@/components/erp/finance/ClosingReminderBanner";

interface HrPayrollTabProps {
  users: any[];
  salaries: any[];
  payslips: any[];
  payrollRequisitions: any[];
  prqMonth: number;
  setPrqMonth: (m: number) => void;
  prqYear: number;
  setPrqYear: (y: number) => void;
  handleOpenPreparePrq: () => void;
  handleEditDraftPrq: (prq: any) => void;
  handleViewPrqDetails: (prq: any) => void;
  handleSaveSalary: (
    username: string,
    basic: number,
    allowances: number,
    deductions: number,
  ) => Promise<void>;
  handleGenerateAdhocPayslip: (
    username: string,
    period: string,
    basic: number,
    allowances: number,
    deductions: number,
  ) => Promise<void>;
}

const MONTHS = [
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
];

export const HrPayrollTab: React.FC<HrPayrollTabProps> = React.memo(
  ({
    users,
    salaries,
    payslips,
    payrollRequisitions,
    prqMonth,
    setPrqMonth,
    prqYear,
    setPrqYear,
    handleOpenPreparePrq,
    handleEditDraftPrq,
    handleViewPrqDetails,
    handleSaveSalary,
    handleGenerateAdhocPayslip,
  }) => {
    const [subTab, setSubTab] = useState<
      "PRQ_HUB" | "SALARY_MASTER" | "PAYSLIP_ARCHIVE"
    >("PRQ_HUB");

    // Salary editing local state
    const [salaryDrafts, setSalaryDrafts] = useState<
      Record<
        string,
        { basic_salary: number; allowances: number; deductions: number }
      >
    >({});
    const [savingUser, setSavingUser] = useState<string | null>(null);

    // Ad-hoc payslip form
    const [adhocUser, setAdhocUser] = useState("");
    const [adhocPeriod, setAdhocPeriod] = useState(
      () => `${MONTHS[new Date().getMonth()]} ${new Date().getFullYear()}`,
    );
    const [adhocBasic, setAdhocBasic] = useState(5000000);
    const [adhocAllow, setAdhocAllow] = useState(500000);
    const [adhocDed, setAdhocDed] = useState(150000);
    const [isGeneratingAdhoc, setIsGeneratingAdhoc] = useState(false);

    const todayDayOfMonth = new Date().getDate();
    const isStandardClosingWindow =
      todayDayOfMonth >= 15 && todayDayOfMonth <= 24;
    const canPreparePrq = isStandardClosingWindow;

    const salaryMap = useMemo(() => {
      const m = new Map<string, any>();
      (salaries || []).forEach((s) => {
        if (s.employee_username) {
          m.set(String(s.employee_username).toLowerCase(), s);
        }
      });
      return m;
    }, [salaries]);

    const activeUsers = useMemo(
      () => (users || []).filter((u) => u.status !== "INACTIVE"),
      [users],
    );

    const getDraftForUser = (username: string) => {
      const key = username.toLowerCase();
      if (salaryDrafts[key]) return salaryDrafts[key];
      const existing = salaryMap.get(key);
      return {
        basic_salary: Number(existing?.basic_salary || 0),
        allowances: Number(existing?.allowances || 0),
        deductions: Number(existing?.deductions || 0),
      };
    };

    const updateDraftField = (
      username: string,
      field: "basic_salary" | "allowances" | "deductions",
      val: number,
    ) => {
      const key = username.toLowerCase();
      const cur = getDraftForUser(username);
      setSalaryDrafts((prev) => ({
        ...prev,
        [key]: { ...cur, [field]: val },
      }));
    };

    const onSaveRow = async (username: string) => {
      const d = getDraftForUser(username);
      setSavingUser(username);
      try {
        await handleSaveSalary(
          username,
          d.basic_salary,
          d.allowances,
          d.deductions,
        );
      } finally {
        setSavingUser(null);
      }
    };

    const onSubmitAdhoc = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!adhocUser) return;
      setIsGeneratingAdhoc(true);
      try {
        await handleGenerateAdhocPayslip(
          adhocUser,
          adhocPeriod,
          adhocBasic,
          adhocAllow,
          adhocDed,
        );
      } finally {
        setIsGeneratingAdhoc(false);
      }
    };

    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        {/* SUB-NAVIGATION TABS */}
        <div className="bg-white p-2.5 rounded-2xl border border-stone-200/80 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab("PRQ_HUB")}
              className={`h-10 px-4 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${
                subTab === "PRQ_HUB"
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Payroll Requisition (PRq) Hub</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("SALARY_MASTER")}
              className={`h-10 px-4 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${
                subTab === "SALARY_MASTER"
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <DollarSign className="w-3.5 h-3.5" />
              <span>Employee Salary Master ({activeUsers.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("PAYSLIP_ARCHIVE")}
              className={`h-10 px-4 rounded-xl text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer flex items-center gap-2 ${
                subTab === "PAYSLIP_ARCHIVE"
                  ? "bg-stone-900 text-white shadow-2xs"
                  : "text-stone-600 hover:bg-stone-100"
              }`}
            >
              <ReceiptText className="w-3.5 h-3.5" />
              <span>Published Payslips ({payslips.length})</span>
            </button>
          </div>

          <div className="h-10 flex items-center justify-between sm:justify-start gap-2.5 px-3.5 bg-stone-50 rounded-xl border border-stone-200 text-xs font-semibold text-stone-700 shrink-0">
            <ShieldCheck className="w-4 h-4 text-stone-800 shrink-0" />
            <span>
              {isStandardClosingWindow
                ? "Closing Window ACTIVE (15th–24th)"
                : "PRq Window Locked (15th–24th Only)"}
            </span>
          </div>
        </div>

        <ClosingReminderBanner
          compact
          periodKey={`${prqYear}-${String(prqMonth).padStart(2, "0")}`}
        />

        {/* SUB-TAB 1: PRQ HUB */}
        {subTab === "PRQ_HUB" && (
          <div className="space-y-5">
            <div className="bg-white p-4 rounded-2xl border border-stone-200/80 shadow-2xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-stone-100 border border-stone-200 text-stone-800 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-extrabold text-stone-900 leading-tight">
                      Monthly Payroll Requisition (PRq) Generator
                    </h3>
                    <span className="px-2 py-0.5 bg-stone-100 text-stone-800 border border-stone-200 rounded-md text-[10px] font-black uppercase tracking-wider">
                      HR → Finance
                    </span>
                  </div>
                  <p className="text-xs font-medium text-stone-500 mt-0.5">
                    {!canPreparePrq
                      ? "ERP policy restricts PRq creation & submission to the 15th–24th of each month."
                      : "Auto-syncs Attendance, Certified Overtime, Leave Deductions & Income Tax/Social Security"}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                <select
                  value={prqMonth}
                  onChange={(e) => setPrqMonth(Number(e.target.value))}
                  className="w-full sm:w-40 h-10 px-3.5 py-0 bg-stone-50 border border-stone-200 rounded-xl text-xs font-bold text-stone-800 outline-none shrink-0 cursor-pointer"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {m}
                    </option>
                  ))}
                </select>

                <select
                  value={prqYear}
                  onChange={(e) => setPrqYear(Number(e.target.value))}
                  className="w-full sm:w-28 h-10 px-3.5 py-0 bg-stone-50 border border-stone-200 rounded-xl text-xs font-mono font-bold text-stone-800 outline-none shrink-0 cursor-pointer"
                >
                  {[2025, 2026, 2027].map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!canPreparePrq}
                  onClick={handleOpenPreparePrq}
                  className="h-10 px-5 bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2 shadow-2xs disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Prepare PRq Matrix</span>
                </button>
              </div>
            </div>

            {/* PRQ DOCUMENTS TABLE */}
            <div className="bg-white rounded-2xl border border-stone-200/80 shadow-2xs overflow-hidden">
              <div className="px-6 py-4 border-b border-stone-200 flex justify-between items-center bg-stone-50/60">
                <h4 className="text-xs font-black uppercase tracking-wider text-stone-700">
                  Submitted & Draft Payroll Requisitions ({payrollRequisitions.length})
                </h4>
                <span className="text-[11px] font-bold text-stone-400">
                  Approved PRqs convert directly into Finance Disbursement Orders (PDV) & GL Journals
                </span>
              </div>

              <Table unbordered className="min-w-[780px] font-bold">
                <TableHeader>
                  <TableRow hoverable={false}>
                    <TableHead className="pl-5">Requisition No</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead className="text-right">Gross Payroll</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net Disbursement</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payrollRequisitions.length === 0 ? (
                    <TableEmpty
                      colSpan={7}
                      message='No Payroll Requisition (PRq) documents created yet. Click "Prepare PRq Matrix" to begin.'
                    />
                  ) : (
                    payrollRequisitions.map((prq) => {
                      const reqNo =
                        prq.requisition_number || prq.requisition_no || prq.id;
                      const netAmount =
                        prq.total_net ?? prq.total_net_pay ?? 0;
                      const statusVariant =
                        prq.status === "CONVERTED"
                          ? "success"
                          : prq.status === "SUBMITTED"
                            ? "info"
                            : prq.status === "REJECTED" ||
                                prq.status === "CANCELLED"
                              ? "danger"
                              : "warning";
                      return (
                        <TableRow key={prq.id}>
                          <TableCell className="pl-5 font-mono font-black text-stone-900">
                            {reqNo}
                            <div className="text-[10px] text-stone-400 font-sans font-semibold">
                              By: @{prq.submitted_by || prq.prepared_by || "HR"}
                            </div>
                          </TableCell>

                          <TableCell className="font-extrabold text-stone-800">
                            {prq.period_name ||
                              `${prq.period_month}/${prq.period_year}`}
                          </TableCell>

                          <TableCell className="text-right font-mono font-bold text-stone-800">
                            {formatRupiah(prq.total_gross || 0)}
                          </TableCell>

                          <TableCell className="text-right font-mono font-bold text-rose-600">
                            -{formatRupiah(prq.total_deductions || 0)}
                          </TableCell>

                          <TableCell className="text-right font-mono font-black text-emerald-700">
                            {formatRupiah(netAmount)}
                          </TableCell>

                          <TableCell className="text-center">
                            <Badge variant={statusVariant} size="sm">
                              {prq.status}
                            </Badge>
                          </TableCell>

                          <TableCell className="pr-5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                onClick={() => handleViewPrqDetails(prq)}
                                leftIcon={<Eye className="w-3.5 h-3.5" />}
                              >
                                Details
                              </Button>

                              {(prq.status === "DRAFT" ||
                                prq.status === "REJECTED") && (
                                <Button
                                  type="button"
                                  variant="amber_soft"
                                  size="xs"
                                  onClick={() => handleEditDraftPrq(prq)}
                                  leftIcon={<Pencil className="w-3.5 h-3.5" />}
                                >
                                  Edit
                                </Button>
                              )}

                              <Button
                                type="button"
                                variant="primary"
                                size="xs"
                                onClick={async () => {
                                  let details = prq.details;
                                  if (!details && prq.details_json) {
                                    try {
                                      details = JSON.parse(prq.details_json);
                                    } catch {
                                      details = [];
                                    }
                                  }
                                  printPrqSummaryReport({ ...prq, details });
                                }}
                                leftIcon={<Printer className="w-3.5 h-3.5" />}
                              >
                                PDF
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {/* SUB-TAB 2: EMPLOYEE SALARY MASTER */}
        {subTab === "SALARY_MASTER" && (
          <div className="bg-white rounded-2xl border border-stone-200/80 shadow-2xs overflow-hidden">
            <div className="px-6 py-4 border-b border-stone-200 bg-stone-50/60 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-stone-900">
                  Master Employee Compensation Registry
                </h4>
                <p className="text-xs text-stone-500 font-medium">
                  Configure base salaries, fixed allowances, and recurring deductions used by the PRq engine.
                </p>
              </div>
            </div>

            <Table unbordered className="min-w-[820px] font-bold">
              <TableHeader>
                <TableRow hoverable={false}>
                  <TableHead className="pl-5">Employee</TableHead>
                  <TableHead>Division &amp; Rank</TableHead>
                  <TableHead className="min-w-[180px]">Basic Salary (IDR)</TableHead>
                  <TableHead className="min-w-[180px]">Fixed Allowances (IDR)</TableHead>
                  <TableHead className="min-w-[180px]">Fixed Deductions (IDR)</TableHead>
                  <TableHead className="pr-5 text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeUsers.map((u) => {
                  const draft = getDraftForUser(u.username);
                  return (
                    <TableRow key={u.username}>
                      <TableCell className="pl-5">
                        <div className="font-extrabold text-stone-900">
                          {u.name || u.username}
                        </div>
                        <div className="text-[10px] font-mono text-stone-400">
                          @{u.username}
                        </div>
                      </TableCell>

                      <TableCell>
                        <Badge variant="neutral" size="sm">
                          {u.role || "STAFF"}
                        </Badge>
                        <span className="text-[10px] text-stone-400 ml-1.5 font-semibold">
                          • {u.level || "STAFF"}
                        </span>
                      </TableCell>

                      <TableCell>
                        <CurrencyInput
                          value={draft.basic_salary}
                          onChange={(val) =>
                            updateDraftField(u.username, "basic_salary", val)
                          }
                          prefix="Rp "
                        />
                      </TableCell>

                      <TableCell>
                        <CurrencyInput
                          value={draft.allowances}
                          onChange={(val) =>
                            updateDraftField(u.username, "allowances", val)
                          }
                          prefix="Rp "
                        />
                      </TableCell>

                      <TableCell>
                        <CurrencyInput
                          value={draft.deductions}
                          onChange={(val) =>
                            updateDraftField(u.username, "deductions", val)
                          }
                          prefix="Rp "
                        />
                      </TableCell>

                      <TableCell className="pr-5 text-right">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          isLoading={savingUser === u.username}
                          onClick={() => onSaveRow(u.username)}
                          leftIcon={<Save className="w-3.5 h-3.5" />}
                        >
                          {savingUser === u.username ? "Saving..." : "Save"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {/* SUB-TAB 3: PAYSLIP ARCHIVE & AD-HOC GENERATOR */}
        {subTab === "PAYSLIP_ARCHIVE" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white p-6 rounded-2xl border border-stone-200/80 shadow-2xs space-y-4 h-fit">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-stone-400 block">
                  Direct Slip Issuance
                </span>
                <h4 className="text-base font-extrabold text-stone-900">
                  Issue Individual Payslip
                </h4>
              </div>

              <form onSubmit={onSubmitAdhoc} className="space-y-3">
                <Select
                  label="Employee"
                  required
                  value={adhocUser}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAdhocUser(val);
                    if (val) {
                      const d = getDraftForUser(val);
                      if (d.basic_salary > 0) setAdhocBasic(d.basic_salary);
                      if (d.allowances > 0) setAdhocAllow(d.allowances);
                      if (d.deductions > 0) setAdhocDed(d.deductions);
                    }
                  }}
                >
                  <option value="">Select Employee...</option>
                  {activeUsers.map((u) => (
                    <option key={u.username} value={u.username}>
                      {u.name || u.username} (@{u.username})
                    </option>
                  ))}
                </Select>

                <Input
                  label="Payroll Period Label"
                  type="text"
                  required
                  value={adhocPeriod}
                  onChange={(e) => setAdhocPeriod(e.target.value)}
                />

                <CurrencyInput
                  label="Basic Salary"
                  value={adhocBasic}
                  onChange={setAdhocBasic}
                  prefix="Rp "
                />

                <CurrencyInput
                  label="Allowances & Overtime (+)"
                  value={adhocAllow}
                  onChange={setAdhocAllow}
                  prefix="Rp "
                />

                <CurrencyInput
                  label="Deductions (-)"
                  value={adhocDed}
                  onChange={setAdhocDed}
                  prefix="Rp "
                />

                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex justify-between items-center">
                  <span className="text-[10px] uppercase font-black text-emerald-800">
                    Net Take-Home Pay
                  </span>
                  <span className="font-mono tabular-nums font-black text-sm text-emerald-700">
                    {formatRupiah(Math.max(0, adhocBasic + adhocAllow - adhocDed))}
                  </span>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  fullWidth
                  isLoading={isGeneratingAdhoc}
                  disabled={!adhocUser}
                  className="uppercase tracking-wider"
                >
                  {isGeneratingAdhoc ? "Publishing..." : "Publish Official Payslip"}
                </Button>
              </form>
            </div>

            <div className="lg:col-span-8 bg-white rounded-2xl border border-stone-200/80 shadow-2xs overflow-hidden">
              <div className="px-6 py-4 border-b border-stone-200 bg-stone-50/60">
                <h4 className="text-xs font-black uppercase tracking-wider text-stone-700">
                  Employee Payslip Ledger ({payslips.length})
                </h4>
              </div>

              <Table unbordered className="min-w-[740px] font-bold">
                <TableHeader>
                  <TableRow hoverable={false}>
                    <TableHead>Employee</TableHead>
                    <TableHead>Period</TableHead>
                    <TableHead className="text-right">Basic</TableHead>
                    <TableHead className="text-right">Allowances</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net Salary</TableHead>
                    <TableHead className="text-right">Slip PDF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payslips.length === 0 ? (
                    <TableEmpty colSpan={7} message="No payslips issued yet." />
                  ) : (
                    payslips.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <div className="font-extrabold text-stone-900">
                            {p.employee_name || p.employee_username}
                          </div>
                          <div className="text-[10px] font-mono text-stone-400">
                            @{p.employee_username}
                          </div>
                        </TableCell>
                        <TableCell className="font-extrabold text-stone-800">
                          {p.period_month}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold">
                          {formatRupiah(p.basic_salary)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-emerald-700">
                          +{formatRupiah(p.allowances)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-rose-600">
                          -{formatRupiah(p.deductions)}
                        </TableCell>
                        <TableCell className="text-right font-mono font-black text-stone-900">
                          {formatRupiah(p.net_salary)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            onClick={() => printOfficialPayslip(p)}
                            leftIcon={<Printer className="w-3.5 h-3.5" />}
                          >
                            Print Slip
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </div>
    );
  },
);
