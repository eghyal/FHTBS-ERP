export type TerminalTabId = "DAILY_RECORD" | "NDP" | "FR" | "DASHBOARD";

export interface TerminalProject {
  id: string;
  name: string;
  spk_number?: string | null;
  customer?: string | null;
  status?: string | null;
  qty?: number | null;
  due_date?: string | null;
  lifecycle_stage?: string | null;
  total_wots: number;
  active_wots: number;
  completed_wots: number;
  today_record_count: number;
  total_record_count: number;
  issue_count: number;
  open_issue_count: number;
}

export interface TerminalWot {
  id: string;
  project_id: string;
  lot_number?: string | null;
  wot_number?: string | null;
  display_wot_number: string;
  wo_number?: string | null;
  spk_number?: string | null;
  project_name?: string | null;
  qty: number;
  completed_qty?: number | null;
  good_units?: number | null;
  reject_units?: number | null;
  status?: string | null;
  current_station_id?: string | null;
  current_station_name?: string | null;
  current_station_code?: string | null;
  current_process_id?: string | null;
  current_process_name?: string | null;
  machine_id?: string | null;
  machine_code?: string | null;
  machine_name?: string | null;
  daily_record_count: number;
  issue_count: number;
  open_issue_count: number;
  last_record_date?: string | null;
}

export type DailyRecordScope = "PROJECT" | "WOT" | "STATION" | "PROCESS";

export interface DailyRecordEntry {
  id: string;
  project_id: string;
  wot_id?: string | null;
  wo_number?: string | null;
  wot_number?: string | null;
  display_wot_number?: string | null;
  scope?: DailyRecordScope | string;
  record_date: string;
  activity: string;
  issue?: string | null;
  has_issue: number | boolean;
  station_id?: string | null;
  station_name?: string | null;
  process_step_id?: string | null;
  process_name?: string | null;
  process_step_sequence?: number | null;
  progress_pct?: number | null;
  blocker_flag?: number | boolean;
  reported_by?: string | null;
  escalated_ndp_id?: string | null;
  ndp_number?: string | null;
  ndp_status?: string | null;
  ndp_severity?: string | null;
  created_at?: string | null;
  is_offline_pending?: boolean;
}

export interface BatchDailyRecordItem {
  process_step_id: string;
  station_id?: string | null;
  progress_pct?: number | null;
  blocker_flag?: boolean;
  record_date?: string;
  activity: string;
  issue?: string;
}

export interface DailyIssueEntry extends DailyRecordEntry {
  project_name?: string | null;
  spk_number?: string | null;
  display_wot_number?: string | null;
  wot_status?: string | null;
  machine_id?: string | null;
  station_name?: string | null;
  process_name?: string | null;
}

export interface DailyIssueSummary {
  total_issues: number;
  open_issues: number;
  escalated_issues: number;
}

export interface SelectOptionItem {
  value: string;
  label: string;
}
