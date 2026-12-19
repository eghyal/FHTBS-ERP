export interface FormFieldDef {
  key: string;
  label: string;
  type: "currency" | "number" | "text" | "textarea" | "boolean";
  required?: boolean;
  placeholder?: string;
}

export interface ClosingItem {
  id: string;
  period_key: string;
  item_code: string;
  category: string;
  title: string;
  description: string;
  assigned_role: string;
  requirement_type: "AUTO_GATE" | "UPLOAD_AND_FORM" | "FORM_ONLY";
  is_required: boolean;
  due_day: number;
  status: "PENDING" | "SUBMITTED" | "VERIFIED" | "REJECTED";
  form_schema: FormFieldDef[];
  payload: Record<string, any>;
  attachment_urls: string[];
  system_diagnostic: Record<string, any>;
  submitted_by?: string | null;
  submitted_at?: string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  rejection_reason?: string | null;
}

export interface ClosingWorkspaceState {
  period: {
    id: string;
    period_key: string;
    period_name: string;
    start_date: string;
    end_date: string;
    status: "OPEN" | "SOFT_LOCKED" | "HARD_CLOSED";
    locked_by?: string;
    locked_at?: string;
    closed_by?: string;
    closed_at?: string;
    reopened_by?: string;
    reopened_at?: string;
    reopen_reason?: string;
    reopen_count?: number;
    notes?: string;
  };
  closing_status?: "OPEN" | "SOFT_LOCKED" | "HARD_CLOSED" | "QUARANTINED_INCOMPLETE";
  window_status: {
    is_open: boolean;
    current_day: number;
    current_date: string;
    current_period_key: string;
    default_closing_period_key?: string;
    days_remaining: number;
    days_until_open: number;
    next_window_label: string;
    message: string;
  };
  checklist_summary: {
    total_items: number;
    required_total: number;
    required_verified: number;
    required_pending: number;
    completion_pct: number;
    all_required_satisfied: boolean;
    pending_titles: string[];
  };
  items: ClosingItem[];
  hris_prq_summary: {
    period_key: string;
    prq_id: string | null;
    requisition_number: string | null;
    prq_status: string;
    submitted_by: string | null;
    submitted_at: string | null;
    headcount: number;
    total_gross: number;
    total_deductions: number;
    total_net: number;
    direct_labor_cost: number;
    opex_salary_cost: number;
    payroll_id: string | null;
    voucher_number: string | null;
    payroll_status: string;
    payroll_paid_at: string | null;
    payslips_total: number;
    payslips_paid: number;
    journal_entries: Array<{
      id: string;
      entry_number: string;
      entry_date: string;
      total_debit: number;
      total_credit: number;
      status: string;
    }>;
    is_reconciled: boolean;
    blockers: string[];
  };
  cutoff_metrics: {
    uninvoiced_dn_count: number;
    unjournaled_tx_count: number;
    unposted_grn_count: number;
    grni_2105_balance: number;
    period_journal_count: number;
  };
  financial_preview: {
    period_key: string;
    period_name: string;
    period_name_id: string;
    start_date: string;
    end_date: string;
    pnl: {
      revenue: number;
      cogs_material: number;
      cogs_labor: number;
      other_direct_cost: number;
      total_cogs: number;
      gross_profit: number;
      gross_margin_pct: number;
      opex_salaries: number;
      opex_general: number;
      opex_logistics: number;
      opex_utilities?: number;
      opex_unexpected?: number;
      opex_maintenance?: number;
      opex_rnd?: number;
      other_opex: number;
      total_opex: number;
      net_profit: number;
      net_margin_pct: number;
    };
    balance_sheet: {
      total_assets: number;
      total_liabilities: number;
      total_equity_before_current_pnl: number;
      current_period_net_profit: number;
      cash_bank_1101: number;
      petty_cash_1109?: number;
      accounts_receivable_1102: number;
      inventory_total: number;
      accounts_payable_2101: number;
      grni_accrual_2105: number;
      accrued_expenses_2107?: number;
      wht_vendor_2108?: number;
    };
    tax_bank_summary: {
      gl_cash_bank_1101: number;
      gl_petty_cash_1109?: number;
      cash_in_period: number;
      cash_out_period: number;
      net_cash_flow_period: number;
      cash_tx_count: number;
      vat_output_2102: number;
      vat_input_1106: number;
      net_vat_payable: number;
      bpjs_payable_2103: number;
      pph_payable_2104: number;
      wht_vendor_2108?: number;
      accrued_expenses_2107?: number;
    };
    trial_balance: Array<{
      code: string;
      name: string;
      category: string;
      normal_balance: string;
      period_debit: number;
      period_credit: number;
      balance_debit: number;
      balance_credit: number;
    }>;
    trial_balance_summary: {
      period_debit: number;
      period_credit: number;
      closing_debit: number;
      closing_credit: number;
      is_balanced: boolean;
    };
  };
  snapshots: Array<{
    id: string;
    period_key: string;
    version: number;
    status: string;
    sealed_by: string;
    sealed_at: string;
    notes?: string;
  }>;
  gates: {
    can_submit_items: boolean;
    can_soft_lock: boolean;
    can_hard_close: boolean;
    can_generate_report: boolean;
    blocking_reasons: string[];
  };
}

export const AUTO_GATE_ROUTE_MAP: Record<string, { label: string; to: string }> = {
  GATE_HRIS_ATTENDANCE_OVERTIME: { label: "HR Portal", to: "/hr" },
  GATE_PRQ_DISBURSEMENT_GL: { label: "Payroll", to: "/payroll" },
  GATE_AR_AP_CUTOFF: { label: "Finance & OPEX", to: "/finance" },
  GATE_INVENTORY_GRNI: { label: "Warehouse STO", to: "/warehouse?tab=STO" },
  GATE_TRIAL_BALANCE: { label: "General Ledger", to: "/gl" },
};

export function getJakartaYearMonth(): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const now = new Date();
  return {
    year: Number(parts.find((p) => p.type === "year")?.value || now.getFullYear()),
    month: Number(parts.find((p) => p.type === "month")?.value || now.getMonth() + 1),
  };
}

export function getRecentPeriodOptions(): Array<{ value: string; label: string }> {
  const { year, month } = getJakartaYearMonth();
  const list: Array<{ value: string; label: string }> = [];
  const formatter = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
  for (let offset = -6; offset <= 1; offset++) {
    const d = new Date(year, month - 1 + offset, 1);
    const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    list.push({ value: val, label: `${formatter.format(d)} (${val})` });
  }
  return list;
}

export function getDefaultPeriodKey(): string {
  const { year, month } = getJakartaYearMonth();
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  return `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
}
