import type { WaveBottleneckMetric } from "@/features/procurement/components/WaveBottleneckInsightPanel";
import type { ManufacturingStrategyMode } from "@/features/procurement/components/ProcurementPlanWorkspace";

export interface WaveGanttItem {
  id: string;
  item_code: string;
  item_name: string;
  uom: string;
  allocated_wave_qty: number;
  unit_price: number;
  subtotal_cost: number;
  lead_time_days: number;
  station_code: string;
  station_need_date: string;
  process_step_name: string;
  product_node_name?: string;
  priority_tier?: string;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string;
  target_order_date?: string;
  qc_ready_date?: string;
  feasible_delivery_date?: string;
  lot_sizing_policy?: string;
  uom_class?: string;
  is_rfq?: boolean;
  price_source?: string;
  price_as_of?: string | null;
}

export type GanttViewMode = "MATERIAL" | "STATION";

export interface MaterialGanttSegment {
  waveId: string;
  waveNumber: number;
  waveStatus?: string;
  orderDate: string;
  arrivalDate: string;
  qcReadyDate: string;
  productionNeedDate: string;
  qty: number;
  uom: string;
  unitPrice: number;
  subtotalCost: number;
  isRfq: boolean;
  leadTimeDays: number;
  stationFocus: string;
  processStepName: string;
  qcBufferDays: number;
  isRowLocked: boolean;
  isSelected: boolean;
  isDragging: boolean;
  severity: "CRITICAL" | "WARNING" | "OPTIMAL";
  slackDays: number;
}

export interface MaterialGanttRow {
  materialKey: string;
  itemCode: string;
  itemName: string;
  uom: string;
  uomClass: string;
  supplierId: string | null;
  supplierName: string;
  leadTimeDays: number;
  unitPrice: number;
  isRfq: boolean;
  totalQty: number;
  totalCost: number;
  worstSeverity: "CRITICAL" | "WARNING" | "OPTIMAL";
  worstSlackDays: number;
  waveNumbers: number[];
  segments: MaterialGanttSegment[];
}

export interface WaveGanttRow {
  id: string;
  wave_number: number;
  station_focus: string;
  bop_process_summary: string;
  supplier_id?: string | null;
  supplier_name?: string | null;
  material_summary?: string | null;
  order_window_label?: string | null;
  target_order_date: string;
  target_arrival_date: string;
  qc_ready_date?: string | null;
  qc_buffer_days?: number;
  feasible_arrival_date?: string;
  feasible_qc_ready_date?: string | null;
  production_need_date: string;
  process_end_date?: string;
  max_lead_time_days: number;
  process_duration_days?: number;
  wot_lot_range?: string;
  schedule_source?: string | null;
  total_qty_units: number;
  estimated_cost: number;
  status?: string;
  items: WaveGanttItem[];
}

export type TimeScalePreset = "DAY" | "WEEK" | "MONTH";

export interface WaveScheduleEntry {
  waveNumber: number;
  orderDate: string;
  arrivalDate: string;
}

export interface WaveScheduleSnapshot {
  timestamp: number;
  label: string;
  entries: WaveScheduleEntry[];
}

export interface CalendarMonthSpan {
  label: string;
  shortLabel: string;
  startPct: number;
  widthPct: number;
}

export interface CalendarDayTick {
  iso: string;
  dayNum: string;
  weekday: string;
  pct: number;
  isWeekend: boolean;
}

export interface WaveOutlayItem {
  waveNumber: number;
  stationFocus: string;
  orderDate: string;
  arrivalDate: string;
  cost: number;
  cumulative: number;
  sharePct: number;
  cumPct: number;
  orderPct: number;
  arrivalPct: number;
}

export interface CashflowSummaryData {
  totalBudget: number;
  waveOutlays: WaveOutlayItem[];
  peakWave: WaveOutlayItem | null;
}

export interface EffectiveWaveDates {
  orderDate: string;
  arrivalDate: string;
  isDragging: boolean;
}

export interface WaveDragState {
  waveNumber: number;
  batchWaveNumbers: number[];
  mode: "MOVE" | "RESIZE_LEFT" | "RESIZE_RIGHT";
  initialClientX: number;
  deltaDays: number;
  initialWavesMap: Record<
    number,
    { orderDate: string; arrivalDate: string; prodNeedDate: string }
  >;
  currentOrderDate: string;
  currentArrivalDate: string;
}

export interface InteractiveWaveGanttCanvasProps {
  waves: WaveGanttRow[];
  projectName?: string;
  spkNumber?: string | null;
  planCode?: string | null;
  masterStartDate?: string | null;
  masterEndDate?: string | null;
  earliestFeasibleStart?: string | null;
  isLocked?: boolean;
  unlockButtonLabel?: string;
  onActivateStrategyPlanning?: () => void;
  onDeactivateStrategyPlanning?: () => void;
  onWaveDateChange: (
    waveNumber: number,
    newOrderDate: string,
    newArrivalDate: string,
  ) => void;
  onBatchWaveDateChange?: (
    updates: {
      waveNumber: number;
      newOrderDate: string;
      newArrivalDate: string;
    }[],
  ) => void;
  onLiveBottleneckMetricsUpdate?: (metrics: WaveBottleneckMetric[]) => void;
  selectedWaveNumbers?: number[];
  onSelectedWavesChange?: (waveNumbers: number[]) => void;
  strategyMode?: ManufacturingStrategyMode;
  onStrategyModeChange?: (mode: ManufacturingStrategyMode) => void;
  wotLotsPerWave?: number;
  totalWotLots?: number;
  onWotLotsPerWaveChange?: (lots: number) => void;
  leadTimeBufferDays?: number;
  onLeadTimeBufferDaysChange?: (days: number) => void;
  vendorSlipSimDays?: number;
  onApplyVendorSlipSimulation?: (days: number) => void;
  onAutoRealignSchedule?: () => void;
  onResetDatesToBaseline?: () => void;
  activeSavedPlanId?: string | null;
  isSaving?: boolean;
  onSavePlan?: () => void;
  submitStrategyLabel?: string;
  isSyncingMasterDates?: boolean;
  onSyncWaveDatesToMaster?: (planId: string) => void;
  isPushingAllPr?: boolean;
  onPushAllWavesToPr?: (planId: string) => void;
  waveOptimizer?: {
    optimalWaveCount: number;
    rationale: string[];
    strategyMode: string;
    minWaves: number;
    maxWaves: number;
  } | null;
  scheduleSource?: string | null;
  onRegenerateAuto?: () => void;
}
