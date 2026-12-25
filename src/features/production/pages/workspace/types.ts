import type {
  BatchDailyRecordItem,
  DailyIssueEntry,
  DailyIssueSummary,
  DailyRecordEntry,
  DailyRecordScope,
  SelectOptionItem,
  TerminalProject,
  TerminalWot,
} from "../terminal/types";

export type {
  BatchDailyRecordItem,
  DailyIssueEntry,
  DailyIssueSummary,
  DailyRecordEntry,
  DailyRecordScope,
  SelectOptionItem,
  TerminalProject,
  TerminalWot,
};

export type ShopFloorMode = "OPERATOR" | "SUPERVISOR";

export type WorkspaceSurface =
  | "DIRECTORY"
  | "DOCUMENT"
  | "ISSUES_NDP"
  | "FLOOR_REQUESTS"
  | "PLAN_VS_ACTUAL"
  | "WIP_LEDGER"
  | "SPV_CHECKLISTS"
  | "FLEET"
  | "FINISHED_FGR";

export type DirectoryViewMode = "BOARD" | "GRID" | "CALENDAR";

export type ProjectWorkflowBucket =
  | "QUEUED"
  | "RUNNING"
  | "BLOCKED_NDP"
  | "COMPLETED_FGR";

export interface UnifiedProject {
  id: string;
  name: string;
  spk_number: string;
  customer_name: string;
  qty: number;
  lot_size: number;
  uom: string;
  start_date?: string | null;
  due_date?: string | null;
  urgency: string;
  priority: number;
  status: string;
  bop_status?: string;
  is_master_set: boolean;
  overall_progress: number;
  risk_level: "ON_TRACK" | "AT_RISK" | "CRITICAL_DELAY";
  wot_count: number;
  completed_wot_count: number;
  active_wots: number;
  bop_count: number;
  completed_bop_count: number;
  today_record_count: number;
  total_record_count: number;
  issue_count: number;
  open_issue_count: number;
  completed_at?: string | null;
  fgr_number?: string | null;
  fgr?: any | null;
  lifecycle_stage?: string | null;
  bucket: ProjectWorkflowBucket;
}

export interface CommandCenterKpi {
  running_wots_count: number;
  queued_wots_count: number;
  total_active_wip_units: number;
  active_line_stops_count: number;
}

export interface ChecklistSummary {
  total: number;
  open: number;
  missed: number;
}
