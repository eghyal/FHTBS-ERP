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

export interface PlanVsActualSeriesPoint {
  date: string;
  label: string;
  planned_pct: number;
  actual_pct: number | null;
  daily_logs_count: number;
  milestone_label?: string | null;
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
  progress_series: PlanVsActualSeriesPoint[];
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
        COALESCE(ps.station_name, s.station_name) AS station_name,
        COALESCE(ps.station_code, s.station_code) AS station_code,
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
      LEFT JOIN project_stations ps ON b.station_id = ps.id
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
        dr.blocker_flag,
        dr.station_id,
        dr.process_step_id,
        dr.progress_pct,
        COALESCE(dr.scope, 'WOT') AS scope,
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
      SELECT
        id,
        ndp_number,
        COALESCE(bop_id, bop_step_id) AS bop_id,
        COALESCE(affected_machine_id, machine_id) AS affected_machine_id,
        COALESCE(reason_category, 'DOWNTIME') AS type,
        COALESCE(severity, 'HIGH') AS severity,
        COALESCE(description, reason_detail, '') AS description,
        status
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

    // Filter matching daily records by explicit process_step_id, WOT active process, or station
    const matchingRecords = allDailyRecords.filter(
      (r) =>
        r.process_step_id === step.id ||
        r.current_bop_id === step.id ||
        r.current_process_id === step.id ||
        (step.station_id && !r.process_step_id && r.station_id === step.station_id),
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
      (n) => n.bop_id === step.id || (step.assigned_machine_id && n.affected_machine_id === step.assigned_machine_id),
    );

    // Latest reported PROCESS daily record progress takes precedence if present
    const latestProcessPctRecord = matchingRecords.find(
      (r) =>
        String(r.scope || "").toUpperCase() === "PROCESS" &&
        r.process_step_id === step.id &&
        r.progress_pct !== null &&
        r.progress_pct !== undefined &&
        Number.isFinite(Number(r.progress_pct)),
    );

    // Actual progress & hours
    const bopProgress = Math.min(100, Math.max(0, Number(step.actual_progress) || 0));
    const progress = latestProcessPctRecord
      ? Math.min(100, Math.max(0, Number(latestProcessPctRecord.progress_pct)))
      : bopProgress;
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
        : "Process paused from Shop Floor terminal";
      criticalCount++;
    } else if (plannedEnd && plannedEnd < todayStr) {
      deviationStatus = "CRITICAL_DELAY";
      deviationReason = `Exceeded PPIC planned target date (${plannedEnd})`;
      varianceHours = stdHours * (1 - progress / 100);
      criticalCount++;
    } else if (plannedStart && plannedStart <= todayStr && progress < 25 && rawStatus === "PENDING") {
      deviationStatus = "LAG";
      deviationReason = "Scheduled start passed but step is not active yet";
      laggingCount++;
    } else if (hasOpenIssue) {
      deviationStatus = "LAG";
      deviationReason = "Open issue flagged in floor daily record";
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

  // Build Planned vs Actual % dot-line trajectory series
  const isRealDate = (d?: string | null): d is string =>
    Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d.slice(0, 10)) && !d.startsWith("2099-"));

  const candidateDates: string[] = [todayStr];
  if (isRealDate(project.start_date)) candidateDates.push(project.start_date.slice(0, 10));
  if (isRealDate(project.due_date)) candidateDates.push(project.due_date.slice(0, 10));
  for (const s of steps) {
    if (isRealDate(s.planned_start_date)) candidateDates.push(s.planned_start_date.slice(0, 10));
    if (isRealDate(s.planned_end_date)) candidateDates.push(s.planned_end_date.slice(0, 10));
  }
  for (const r of allDailyRecords) {
    if (isRealDate(r.record_date)) candidateDates.push(r.record_date.slice(0, 10));
  }

  candidateDates.sort();
  const minDateStr = candidateDates[0] || todayStr;
  const maxDateStr = candidateDates[candidateDates.length - 1] || todayStr;

  const toUtcMs = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
  };
  const fromUtcMs = (ms: number) => {
    const dt = new Date(ms);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const dayMs = 86400000;
  const startMs = toUtcMs(minDateStr);
  const endMs = Math.max(startMs + dayMs * 6, toUtcMs(maxDateStr));
  const spanDays = Math.max(1, Math.round((endMs - startMs) / dayMs));
  const sampleStepDays = Math.max(1, Math.ceil(spanDays / 16));

  const timelineDateSet = new Set<string>();
  for (let ms = startMs; ms <= endMs; ms += sampleStepDays * dayMs) {
    timelineDateSet.add(fromUtcMs(ms));
  }
  timelineDateSet.add(minDateStr);
  timelineDateSet.add(todayStr);
  timelineDateSet.add(maxDateStr);
  for (const r of allDailyRecords) {
    if (isRealDate(r.record_date)) timelineDateSet.add(r.record_date.slice(0, 10));
  }
  const sortedDates = Array.from(timelineDateSet).sort();

  const recordsAscending = [...allDailyRecords].sort((a, b) => {
    const da = String(a.record_date || "");
    const dbDate = String(b.record_date || "");
    if (da !== dbDate) return da.localeCompare(dbDate);
    return String(a.created_at || "").localeCompare(String(b.created_at || ""));
  });

  const logsByDate = new Map<string, number>();
  for (const r of allDailyRecords) {
    if (isRealDate(r.record_date)) {
      const k = r.record_date.slice(0, 10);
      logsByDate.set(k, (logsByDate.get(k) || 0) + 1);
    }
  }

  const totalStepWeight = steps.reduce((acc, s) => acc + Math.max(1, s.planned_hours || 1), 0);
  const currentActualWeighted =
    totalStepWeight > 0
      ? steps.reduce((acc, s) => acc + s.actual_progress * Math.max(1, s.planned_hours || 1), 0) /
        totalStepWeight
      : 0;

  const formatShortAxisLabel = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  };

  const progressSeries: PlanVsActualSeriesPoint[] = sortedDates.map((d) => {
    const dMs = toUtcMs(d);

    let plannedPct = 0;
    if (steps.length > 0 && totalStepWeight > 0) {
      let weightedSum = 0;
      for (const s of steps) {
        const w = Math.max(1, s.planned_hours || 1);
        const sStart = isRealDate(s.planned_start_date) ? s.planned_start_date.slice(0, 10) : minDateStr;
        const sEnd = isRealDate(s.planned_end_date) ? s.planned_end_date.slice(0, 10) : maxDateStr;
        const sStartMs = toUtcMs(sStart);
        const sEndMs = Math.max(sStartMs + dayMs, toUtcMs(sEnd));
        let ratio = 0;
        if (dMs >= sEndMs) ratio = 1;
        else if (dMs > sStartMs) ratio = (dMs - sStartMs) / (sEndMs - sStartMs);
        weightedSum += ratio * 100 * w;
      }
      plannedPct = Number((weightedSum / totalStepWeight).toFixed(1));
    } else {
      const pEndMs = Math.max(startMs + dayMs, toUtcMs(maxDateStr));
      const ratio = dMs >= pEndMs ? 1 : dMs <= startMs ? 0 : (dMs - startMs) / (pEndMs - startMs);
      plannedPct = Number((ratio * 100).toFixed(1));
    }

    let actualPct: number | null = null;
    if (d <= todayStr) {
      if (steps.length > 0 && totalStepWeight > 0) {
        const pctByStep = new Map<string, number>();
        for (const r of recordsAscending) {
          const rDate = isRealDate(r.record_date) ? r.record_date.slice(0, 10) : "";
          if (!rDate || rDate > d) break;
          const sid = r.process_step_id || r.current_process_id || r.current_bop_id;
          if (
            sid &&
            r.progress_pct !== null &&
            r.progress_pct !== undefined &&
            Number.isFinite(Number(r.progress_pct))
          ) {
            pctByStep.set(String(sid), Math.min(100, Math.max(0, Number(r.progress_pct))));
          }
        }

        if (pctByStep.size > 0) {
          let actualSum = 0;
          for (const s of steps) {
            const w = Math.max(1, s.planned_hours || 1);
            const val = pctByStep.get(s.id) ?? (d === todayStr ? s.actual_progress : 0);
            actualSum += val * w;
          }
          actualPct = Number((actualSum / totalStepWeight).toFixed(1));
        } else {
          actualPct = d === todayStr ? Number(currentActualWeighted.toFixed(1)) : 0;
        }
      } else {
        actualPct = d === todayStr ? Number(currentActualWeighted.toFixed(1)) : 0;
      }
    }

    let milestoneLabel: string | null = null;
    if (isRealDate(project.due_date) && d === project.due_date.slice(0, 10)) {
      milestoneLabel = "Target Due";
    } else if (d === todayStr) {
      milestoneLabel = "Today";
    } else {
      const endingStep = steps.find(
        (s) => isRealDate(s.planned_end_date) && s.planned_end_date.slice(0, 10) === d,
      );
      if (endingStep) milestoneLabel = `#${endingStep.step_sequence} Target`;
    }

    return {
      date: d,
      label: formatShortAxisLabel(d),
      planned_pct: plannedPct,
      actual_pct: actualPct,
      daily_logs_count: logsByDate.get(d) || 0,
      milestone_label: milestoneLabel,
    };
  });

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
    progress_series: progressSeries,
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
