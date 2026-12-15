import db from "../db/database.ts";

export interface PlanVsActualStep {
  id: string;
  step_sequence: number;
  process_name: string;
  station_id: string | null;
  station_name: string;
  station_code: string;
  assigned_machine_id: string | null;
  machine_code: string | null;
  machine_name: string | null;

  // Planned (PPIC MPS & Takt)
  planned_start_date: string | null;
  planned_end_date: string | null;
  planned_hours: number;
  standard_hours: number;
  cycle_time_minutes: number;
  target_qty: number;

  // Actual (Shop Floor Execution)
  actual_status: "PENDING" | "SCHEDULED" | "RUNNING" | "PAUSED" | "COMPLETED";
  actual_progress: number;
  actual_start_date: string | null;
  actual_end_date: string | null;
  completed_qty: number;
  good_units: number;
  reject_units: number;

  // Floor Daily Records & Issues
  today_records_count: number;
  total_records_count: number;
  latest_record: {
    record_date: string;
    activity: string;
    issue: string | null;
    has_issue: boolean;
    reported_by: string;
    created_at: string;
  } | null;
  has_open_issue: boolean;
  active_ndp: {
    ndp_number: string;
    type: string;
    severity: string;
    description: string;
  } | null;

  // Deviation Analysis
  deviation_status: "ON_TRACK" | "LAG" | "CRITICAL_DELAY" | "COMPLETED";
  variance_hours: number;
  deviation_reason: string | null;
}

export interface PlanVsActualComparisonResult {
  ok: boolean;
  project: {
    id: string;
    name: string;
    spk_number: string | null;
    customer: string | null;
    status: string;
    due_date: string;
    start_date: string | null;
    qty: number;
    lot_size: number;
  };
  steps: PlanVsActualStep[];
  kpi: {
    total_steps: number;
    completed_steps: number;
    on_track_steps: number;
    lagging_steps: number;
    critical_delay_steps: number;
    schedule_adherence_pct: number;
    planned_hours_total: number;
    actual_hours_estimate: number;
    today_records_count: number;
    open_issues_count: number;
    active_ndps_count: number;
  };
  generated_at: string;
}

export function computePlanVsActual(projectId: string): PlanVsActualComparisonResult {
  const project = db
    .prepare(
      `
      SELECT id, name, spk_number, customer, status, due_date, start_date, qty, lot_size
      FROM projects
      WHERE id = ?
    `,
    )
    .get(projectId) as any;

  if (!project) {
    throw new Error(`Project with ID ${projectId} not found.`);
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const nowMs = Date.now();

  // Load process steps
  const rawSteps = db
    .prepare(
      `
      SELECT
        b.id,
        b.step_sequence,
        b.process_name,
        b.station_id,
        s.station_name,
        s.station_code,
        b.assigned_machine_id,
        i.item_code AS machine_code,
        i.name AS machine_name,
        b.start_date AS planned_start_date,
        b.end_date AS planned_end_date,
        b.standard_hours,
        b.cycle_time_minutes,
        b.status AS actual_status,
        b.progress AS actual_progress,
        b.actual_start_date,
        b.actual_end_date
      FROM bill_of_processes b
      LEFT JOIN stations s ON b.station_id = s.id
      LEFT JOIN items i ON b.assigned_machine_id = i.id
      WHERE b.project_id = ?
      ORDER BY b.step_sequence ASC
    `,
    )
    .all(projectId) as any[];

  // Load daily records for this project
  const allDailyRecords = db
    .prepare(
      `
      SELECT
        dr.id,
        dr.project_id,
        dr.wot_id,
        dr.record_date,
        dr.activity,
        dr.issue,
        dr.has_issue,
        dr.station_id,
        dr.reported_by,
        dr.created_at,
        w.current_process_id,
        w.current_bop_id
      FROM wot_daily_records dr
      LEFT JOIN work_order_tickets w ON dr.wot_id = w.id
      WHERE dr.project_id = ?
      ORDER BY dr.record_date DESC, dr.created_at DESC
    `,
    )
    .all(projectId) as any[];

  // Load active NDPs
  const activeNdps = db
    .prepare(
      `
      SELECT id, ndp_number, bop_id, affected_machine_id, type, severity, description, status
      FROM notice_to_down_processes
      WHERE project_id = ? AND status IN ('ACTIVE', 'OPEN')
    `,
    )
    .all(projectId) as any[];

  // Map WOT production summaries for units
  const wotSummary = db
    .prepare(
      `
      SELECT
        SUM(COALESCE(good_units, 0)) AS total_good,
        SUM(COALESCE(reject_units, 0)) AS total_reject,
        COUNT(CASE WHEN status IN ('COMPLETED', 'FINISHED') THEN 1 END) AS completed_wots,
        COUNT(*) AS total_wots
      FROM work_order_tickets
      WHERE project_id = ?
    `,
    )
    .get(projectId) as any;

  let totalPlannedHours = 0;
  let totalActualHours = 0;
  let completedCount = 0;
  let onTrackCount = 0;
  let laggingCount = 0;
  let criticalCount = 0;
  let totalTodayRecords = 0;
  let totalOpenIssues = 0;

  const steps: PlanVsActualStep[] = rawSteps.map((step) => {
    const plannedStart = step.planned_start_date || project.start_date || todayStr;
    const plannedEnd = step.planned_end_date || project.due_date || todayStr;
    const stdHours = Number(step.standard_hours) || (Number(step.cycle_time_minutes || 15) / 60) * (project.qty || 1);
    totalPlannedHours += stdHours;

    // Filter matching daily records by process or station
    const matchingRecords = allDailyRecords.filter(
      (r) =>
        r.current_bop_id === step.id ||
        r.current_process_id === step.id ||
        (step.station_id && r.station_id === step.station_id)
    );

    const todayRecords = matchingRecords.filter((r) => r.record_date === todayStr);
    totalTodayRecords += todayRecords.length;

    const latestRecord = matchingRecords[0]
      ? {
          record_date: matchingRecords[0].record_date,
          activity: matchingRecords[0].activity,
          issue: matchingRecords[0].issue,
          has_issue: Boolean(matchingRecords[0].has_issue),
          reported_by: matchingRecords[0].reported_by,
          created_at: matchingRecords[0].created_at,
        }
      : null;

    const hasOpenIssue = matchingRecords.some((r) => Boolean(r.has_issue));
    if (hasOpenIssue) totalOpenIssues++;

    // Matching active NDP
    const stepNdp = activeNdps.find(
      (n) => n.bop_id === step.id || (step.assigned_machine_id && n.affected_machine_id === step.assigned_machine_id)
    );

    // Actual progress & hours
    const progress = Math.min(100, Math.max(0, Number(step.actual_progress) || 0));
    const estimatedActualHours = (progress / 100) * stdHours;
    totalActualHours += estimatedActualHours;

    const rawStatus = String(step.actual_status || "PENDING").toUpperCase() as any;

    // Deviation Status Calculation
    let deviationStatus: "ON_TRACK" | "LAG" | "CRITICAL_DELAY" | "COMPLETED" = "ON_TRACK";
    let deviationReason: string | null = null;
    let varianceHours = 0;

    if (rawStatus === "COMPLETED" || progress >= 100) {
      deviationStatus = "COMPLETED";
      completedCount++;
    } else if (stepNdp || rawStatus === "PAUSED") {
      deviationStatus = "CRITICAL_DELAY";
      deviationReason = stepNdp
        ? `Line stopped by NDP #${stepNdp.ndp_number} (${stepNdp.type})`
        : "Proses sedang di-pause oleh Floor Terminal";
      criticalCount++;
    } else if (plannedEnd && plannedEnd < todayStr) {
      deviationStatus = "CRITICAL_DELAY";
      deviationReason = `Melewati batas target penyelesaian PPIC (${plannedEnd})`;
      varianceHours = stdHours * (1 - progress / 100);
      criticalCount++;
    } else if (plannedStart && plannedStart <= todayStr && progress < 25 && rawStatus === "PENDING") {
      deviationStatus = "LAG";
      deviationReason = "Jadwal sudah dimulai namun proses belum berjalan aktif";
      laggingCount++;
    } else if (hasOpenIssue) {
      deviationStatus = "LAG";
      deviationReason = "Terdapat catatan isu pada floor daily record";
      laggingCount++;
    } else {
      deviationStatus = "ON_TRACK";
      onTrackCount++;
    }

    return {
      id: step.id,
      step_sequence: step.step_sequence || 1,
      process_name: step.process_name,
      station_id: step.station_id || null,
      station_name: step.station_name || "Unassigned Station",
      station_code: step.station_code || "STN",
      assigned_machine_id: step.assigned_machine_id || null,
      machine_code: step.machine_code || null,
      machine_name: step.machine_name || null,

      planned_start_date: plannedStart,
      planned_end_date: plannedEnd,
      planned_hours: Number(stdHours.toFixed(1)),
      standard_hours: Number(stdHours.toFixed(1)),
      cycle_time_minutes: Number(step.cycle_time_minutes || 15),
      target_qty: project.qty || 1,

      actual_status: rawStatus,
      actual_progress: progress,
      actual_start_date: step.actual_start_date || null,
      actual_end_date: step.actual_end_date || null,
      completed_qty: Math.round(((progress / 100) * (project.qty || 1))),
      good_units: wotSummary?.total_good || 0,
      reject_units: wotSummary?.total_reject || 0,

      today_records_count: todayRecords.length,
      total_records_count: matchingRecords.length,
      latest_record: latestRecord,
      has_open_issue: hasOpenIssue,
      active_ndp: stepNdp
        ? {
            ndp_number: stepNdp.ndp_number,
            type: stepNdp.type,
            severity: stepNdp.severity,
            description: stepNdp.description,
          }
        : null,

      deviation_status: deviationStatus,
      variance_hours: Number(varianceHours.toFixed(1)),
      deviation_reason: deviationReason,
    };
  });

  const totalSteps = steps.length;
  const adherencePct =
    totalSteps > 0
      ? Math.round(((completedCount + onTrackCount) / totalSteps) * 100)
      : 100;

  return {
    ok: true,
    project: {
      id: project.id,
      name: project.name,
      spk_number: project.spk_number,
      customer: project.customer,
      status: project.status,
      due_date: project.due_date,
      start_date: project.start_date,
      qty: project.qty || 1,
      lot_size: project.lot_size || 1,
    },
    steps,
    kpi: {
      total_steps: totalSteps,
      completed_steps: completedCount,
      on_track_steps: onTrackCount,
      lagging_steps: laggingCount,
      critical_delay_steps: criticalCount,
      schedule_adherence_pct: adherencePct,
      planned_hours_total: Number(totalPlannedHours.toFixed(1)),
      actual_hours_estimate: Number(totalActualHours.toFixed(1)),
      today_records_count: totalTodayRecords,
      open_issues_count: totalOpenIssues,
      active_ndps_count: activeNdps.length,
    },
    generated_at: new Date().toISOString(),
  };
}
