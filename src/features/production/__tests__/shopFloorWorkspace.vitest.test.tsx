import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { resolveDefaultWorkspaceMode } from "../hooks/useShopFloorWorkspace";
import { ShopFloorDirectoryView } from "../pages/workspace/ShopFloorDirectoryView";
import { ShopFloorProjectAnalytics } from "../pages/workspace/ShopFloorProjectAnalytics";
import { DailyRecordPanel } from "../components/DailyRecordPanel";
import type {
  DailyRecordEntry,
  TerminalWot,
  UnifiedProject,
} from "../pages/workspace/types";

const mockApiFetch = vi.fn();

vi.mock("@/utils/api", () => ({
  apiFetch: (...args: any[]) => mockApiFetch(...args),
}));

vi.mock("@/shared/contexts/ToastContext", () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

// Lightweight Recharts ResponsiveContainer stub for JSDOM dimensions
vi.mock("recharts", async () => {
  const actual = await vi.importActual<any>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 640, height: 260 }}>{children}</div>
    ),
  };
});

const SAMPLE_PROJECTS: UnifiedProject[] = [
  {
    id: "PRJ-1",
    name: "Paving Mould A1",
    spk_number: "WO-2026-001",
    customer_name: "PT Karya Beton",
    qty: 100,
    lot_size: 25,
    uom: "PCS",
    start_date: "2026-12-20",
    due_date: "2026-12-28",
    urgency: "HIGH",
    priority: 1,
    status: "IN_PRODUCTION",
    bop_status: "AUTHORIZED",
    is_master_set: true,
    overall_progress: 60,
    risk_level: "ON_TRACK",
    wot_count: 4,
    completed_wot_count: 2,
    active_wots: 2,
    bop_count: 2,
    completed_bop_count: 1,
    today_record_count: 3,
    total_record_count: 8,
    issue_count: 1,
    open_issue_count: 1,
    bucket: "RUNNING",
  },
  {
    id: "PRJ-2",
    name: "Heavy Hopper Assembly",
    spk_number: "WO-2026-002",
    customer_name: "CV Sinar Jaya",
    qty: 50,
    lot_size: 10,
    uom: "UNIT",
    start_date: "2026-12-10",
    due_date: "2026-12-22",
    urgency: "NORMAL",
    priority: 2,
    status: "COMPLETED",
    bop_status: "AUTHORIZED",
    is_master_set: true,
    overall_progress: 100,
    risk_level: "ON_TRACK",
    wot_count: 5,
    completed_wot_count: 5,
    active_wots: 0,
    bop_count: 4,
    completed_bop_count: 4,
    today_record_count: 0,
    total_record_count: 12,
    issue_count: 0,
    open_issue_count: 0,
    fgr_number: "FGR-WO-2026-002",
    bucket: "COMPLETED_FGR",
  },
];

const SAMPLE_WOTS: TerminalWot[] = [
  {
    id: "WOT-1",
    project_id: "PRJ-1",
    display_wot_number: "WOT-001",
    wo_number: "WO-2026-001",
    qty: 50,
    status: "RUNNING",
    current_station_id: "ST-2",
    current_station_name: "Welding Bay",
    current_process_id: "PROC-2",
    current_process_name: "MIG Welding",
    daily_record_count: 2,
    issue_count: 0,
    open_issue_count: 0,
  },
];

const SAMPLE_PROCESSES = [
  {
    id: "PROC-1",
    step_sequence: 1,
    process_name: "Laser Cutting",
    station_id: "ST-1",
    station_name: "Cutting Bay",
    progress: 100,
    status: "COMPLETED",
  },
  {
    id: "PROC-2",
    step_sequence: 2,
    process_name: "MIG Welding",
    station_id: "ST-2",
    station_name: "Welding Bay",
    progress: 40,
    status: "IN_PROGRESS",
  },
];

const SAMPLE_RECORDS: DailyRecordEntry[] = [
  {
    id: "DR-1",
    project_id: "PRJ-1",
    wot_id: "WOT-1",
    scope: "PROCESS",
    process_step_id: "PROC-1",
    process_name: "Laser Cutting",
    process_step_sequence: 1,
    station_id: "ST-1",
    station_name: "Cutting Bay",
    progress_pct: 100,
    record_date: "2026-12-24",
    activity: "Cut 50 plates cleanly",
    has_issue: 0,
    reported_by: "Operator A",
  },
  {
    id: "DR-2",
    project_id: "PRJ-1",
    wot_id: "WOT-1",
    scope: "PROCESS",
    process_step_id: "PROC-2",
    process_name: "MIG Welding",
    process_step_sequence: 2,
    station_id: "ST-2",
    station_name: "Welding Bay",
    progress_pct: 40,
    record_date: "2026-12-25",
    activity: "Tacked main frame seams",
    has_issue: 0,
    reported_by: "Operator B",
  },
];

describe("Unified Shop Floor Workspace", () => {
  beforeEach(() => {
    mockApiFetch.mockReset();
  });

  it("resolves mode automatically from user level and role without route or query overrides", () => {
    expect(
      resolveDefaultWorkspaceMode({ role: "PRODUCTION", level: "STAFF" }),
    ).toBe("OPERATOR");
    expect(
      resolveDefaultWorkspaceMode({ role: "PRODUCTION", level: "SUPERVISOR" }),
    ).toBe("SUPERVISOR");
    expect(
      resolveDefaultWorkspaceMode({ role: "PRODUCTION", level: "MANAGER" }),
    ).toBe("SUPERVISOR");
    expect(
      resolveDefaultWorkspaceMode({ role: "PRODUCTION", level: "SUPER_ADMIN" }),
    ).toBe("SUPERVISOR");
    expect(
      resolveDefaultWorkspaceMode({ role: "FC", level: "STAFF" }),
    ).toBe("SUPERVISOR");
    expect(
      resolveDefaultWorkspaceMode({ role: "ADMIN", level: "STAFF" }),
    ).toBe("SUPERVISOR");
    expect(resolveDefaultWorkspaceMode(null)).toBe("OPERATOR");
  });

  it("renders Kanban Board, Grid Table, and Calendar views and allows switching", () => {
    const onChangeViewMode = vi.fn();
    const onOpenDocument = vi.fn();

    const { rerender } = render(
      <ShopFloorDirectoryView
        viewMode="BOARD"
        onChangeViewMode={onChangeViewMode}
        projects={SAMPLE_PROJECTS}
        isLoading={false}
        pinnedProjectIds={["PRJ-1"]}
        onTogglePin={() => {}}
        onOpenDocument={onOpenDocument}
        onOpenFgr={() => {}}
        isOpeningFgrId={null}
      />,
    );

    expect(screen.getByText("Running on Floor")).toBeTruthy();
    expect(screen.getByText("Paving Mould A1")).toBeTruthy();

    fireEvent.click(screen.getByText("Grid"));
    expect(onChangeViewMode).toHaveBeenCalledWith("GRID");

    rerender(
      <ShopFloorDirectoryView
        viewMode="GRID"
        onChangeViewMode={onChangeViewMode}
        projects={SAMPLE_PROJECTS}
        isLoading={false}
        pinnedProjectIds={["PRJ-1"]}
        onTogglePin={() => {}}
        onOpenDocument={onOpenDocument}
        onOpenFgr={() => {}}
        isOpeningFgrId={null}
      />,
    );
    expect(screen.getByText("WO-2026-001")).toBeTruthy();

    fireEvent.click(screen.getByText("Calendar"));
    expect(onChangeViewMode).toHaveBeenCalledWith("CALENDAR");
  });

  it("renders read-only Project Analytics Hub with Percentage Rings, Dot-Line Chart, and Schedule Calendar without Daily Log inputs", () => {
    const onJumpToPlanVsActual = vi.fn();

    render(
      <ShopFloorProjectAnalytics
        project={SAMPLE_PROJECTS[0]}
        comparison={{
          ok: true,
          project: {
            id: "PRJ-1",
            name: "Paving Mould A1",
            spk_number: "WO-2026-001",
            customer: "PT Karya Beton",
            status: "IN_PRODUCTION",
            due_date: "2026-12-28",
            start_date: "2026-12-20",
            qty: 100,
            lot_size: 25,
          },
          steps: [],
          progress_series: [
            {
              date: "2026-12-20",
              label: "Dec 20",
              planned_pct: 0,
              actual_pct: 0,
              daily_logs_count: 0,
            },
            {
              date: "2026-12-25",
              label: "Dec 25",
              planned_pct: 62,
              actual_pct: 68,
              daily_logs_count: 2,
              milestone_label: "Today",
            },
            {
              date: "2026-12-28",
              label: "Dec 28",
              planned_pct: 100,
              actual_pct: null,
              daily_logs_count: 0,
              milestone_label: "Target Due",
            },
          ],
          kpi: {
            total_steps: 2,
            completed_steps: 1,
            on_track_steps: 1,
            lagging_steps: 0,
            critical_delay_steps: 0,
            schedule_adherence_pct: 100,
            planned_hours_total: 20,
            actual_hours_estimate: 14,
            today_records_count: 2,
            open_issues_count: 0,
            active_ndps_count: 0,
          },
          generated_at: "2026-12-25T00:00:00.000Z",
        }}
        isLoadingComparison={false}
        wots={SAMPLE_WOTS}
        records={SAMPLE_RECORDS}
        scopeRollup={{ project_progress_pct: 68 }}
        onJumpToPlanVsActual={onJumpToPlanVsActual}
      />,
    );

    expect(screen.getByText("Overall Progress")).toBeTruthy();
    expect(screen.getByText("68%")).toBeTruthy();
    expect(screen.getByText("Planned vs Actual Progress Trajectory (%)")).toBeTruthy();
    expect(screen.getByText("+6% Ahead")).toBeTruthy();
    expect(screen.getByText(/Project Schedule & Activity Calendar/)).toBeTruthy();

    // No Daily Log submission inputs on Project Landing Page
    expect(screen.queryByText("Save Process Log")).toBeNull();
    expect(screen.queryByText("Batch Table")).toBeNull();

    fireEvent.click(screen.getByText("Log in Plan vs Actual"));
    expect(onJumpToPlanVsActual).toHaveBeenCalledTimes(1);
  });

  it("hosts full fast-input Process Daily Log and Batch Table inside DailyRecordPanel for Plan vs Actual", async () => {
    mockApiFetch.mockImplementation(async (url: string, options?: any) => {
      if (url.includes("/scope-options")) {
        return {
          ok: true,
          data: {
            wots: SAMPLE_WOTS,
            stations: [],
            processes: SAMPLE_PROCESSES,
          },
        };
      }
      if (url.includes("/scope-rollup/")) {
        return {
          ok: true,
          data: {
            ok: true,
            project_progress_pct: 70,
            processes: [],
          },
        };
      }
      if (url.includes("/daily-records/batch") && options?.method === "POST") {
        return {
          ok: true,
          data: { ok: true, success: true, message: "Saved 1 process daily log." },
        };
      }
      if (url.includes("/daily-records") && options?.method === "POST") {
        return {
          ok: true,
          data: { ok: true, success: true, message: "Process daily log saved." },
        };
      }
      if (url.includes("/daily-records")) {
        return {
          ok: true,
          data: { ok: true, records: SAMPLE_RECORDS },
        };
      }
      return { ok: true, data: {} };
    });

    const onRecordCreated = vi.fn();

    render(
      <DailyRecordPanel
        projectId="PRJ-1"
        projectName="Paving Mould A1"
        selectedStepId="PROC-2"
        user={{ username: "operator1", name: "Operator One" }}
        onRecordCreated={onRecordCreated}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/MIG Welding/).length).toBeGreaterThan(0);
    });

    // No 4-way scope switcher
    expect(screen.queryByText("PROJECT")).toBeNull();

    // Filter history by selected process
    fireEvent.click(screen.getByText(/#2 Only/));
    expect(screen.getByText("Tacked main frame seams")).toBeTruthy();
    expect(screen.queryByText("Cut 50 plates cleanly")).toBeNull();

    // Duplicate + Quick Preset + Quick Template + Submit
    fireEvent.click(screen.getByText("Duplicate"));
    fireEvent.click(screen.getByText("75%"));
    fireEvent.click(screen.getByText("+ Running OK"));
    fireEvent.click(screen.getByText("Save Process Log"));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/production/terminal/daily-records",
        expect.objectContaining({ method: "POST" }),
        "operator1",
      );
    });

    // Switch to Batch Table and submit atomically
    fireEvent.click(screen.getByText("Batch Table"));
    fireEvent.click(screen.getByText("Pre-fill Active Steps"));
    fireEvent.click(screen.getByText(/Save 1 Process Log/));

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/production/terminal/daily-records/batch",
        expect.objectContaining({ method: "POST" }),
        "operator1",
      );
    });
  });
});
