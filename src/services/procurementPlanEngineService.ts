import db from "../db/database.ts";
import { logAudit } from "../utils/audit.ts";
import { outboxService } from "../services/outboxService.ts";
import {
  calculateFinancialBreakdown,
  type TaxScheme,
} from "../services/financialCalculationService.ts";
import {
  addWorkingDaysIso,
  workingDaysBetweenIso,
  snapToWorkingDayIso,
  resolveEffectiveLeadTimeDays,
  applyLotSizingRule,
  normalizeLotSizingPolicy,
  resolveClampedItemDeliveryDate,
  evaluateWaveWorkingDaySchedule,
  resolveQcBufferDays,
  getOrderReleaseCohortIso,
  evaluateProcurementReconciliation,
  resolveItemUnitPrice,
  resolveUomClass,
  roundQtyByUom,
  suggestOptimalWaveCount,
  type UomClass,
  type SupplierPriceRecord,
  type ResolvedSsotPrice,
  type LotSizingPolicy,
} from "../utils/procurementCalculator.ts";
import { evaluatePpicTaktAndCapacity } from "../utils/taktTimeCalculator.ts";
import {
  buildWotsFromOrder,
  partitionWotsIntoContiguousGroups,
} from "../domain/manufacturing/wot.ts";
import {
  allocateByWeightsMinor,
  fromMinorUnits,
  toMinorUnits,
} from "../domain/manufacturing/quantity.ts";
import { getTodayJakartaIso } from "../domain/manufacturing/calendar.ts";
import {
  computeProjectPlanningInputHash,
  getLatestScheduleVersionV2,
} from "./production/productionSchedulerV2.ts";


export const PROCUREMENT_PLAN_ROLES = [
  "PURCHASING",
  "WAREHOUSE",
  "PPIC",
  "PRODUCTION",
  "ENGINEERING",
  "FC",
  "FINANCE",
  "BOD",
  "DIRECTOR",
  "ADMIN",
  "SUPERADMIN",
];

export type ManufacturingStrategyMode =
  | "BOP_STAGE_AND_WOT_LOT"
  | "BOP_PROCESS_SEQUENCE"
  | "WOT_BATCH_CADENCE";

export type ManufacturingPriorityTier =
  | "CRITICAL_MAIN"
  | "CORE_PROCESS"
  | "SUPPORTING";

function safeAddColumn(table: string, columnDef: string) {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
  } catch (_e) {
    // Column already exists
  }
}

export function ensureProcurementPlanSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS procurement_plans (
      id TEXT PRIMARY KEY,
      plan_code TEXT NOT NULL,
      project_id TEXT NOT NULL,
      project_name TEXT,
      spk_number TEXT,
      plan_name TEXT NOT NULL,
      source_type TEXT DEFAULT 'PR_QUEUE',
      strategy_mode TEXT DEFAULT 'BOP_STAGE_AND_WOT_LOT',
      total_waves INTEGER DEFAULT 1,
      lead_time_buffer_days INTEGER DEFAULT 3,
      wave_interval_days INTEGER DEFAULT 5,
      wot_lots_per_wave INTEGER DEFAULT 1,
      master_lot_size INTEGER DEFAULT 10,
      total_wot_lots INTEGER DEFAULT 1,
      shift_hours INTEGER DEFAULT 8,
      factory_factor REAL DEFAULT 85,
      total_items_count INTEGER DEFAULT 0,
      total_lot_qty REAL DEFAULT 0,
      total_estimated_budget REAL DEFAULT 0,
      status TEXT DEFAULT 'ACTIVE',
      notes TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS procurement_plan_waves (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      wave_number INTEGER NOT NULL,
      wave_name TEXT NOT NULL,
      station_focus TEXT,
      station_id TEXT,
      station_code TEXT,
      bop_process_summary TEXT,
      wot_lot_range TEXT,
      wot_batch_ratio REAL DEFAULT 1,
      priority_focus TEXT DEFAULT 'CRITICAL_MAIN',
      critical_items_count INTEGER DEFAULT 0,
      core_items_count INTEGER DEFAULT 0,
      supporting_items_count INTEGER DEFAULT 0,
      target_order_date TEXT NOT NULL,
      target_arrival_date TEXT NOT NULL,
      production_need_date TEXT NOT NULL,
      estimated_cost REAL DEFAULT 0,
      total_qty_units REAL DEFAULT 0,
      status TEXT DEFAULT 'PLANNED',
      generated_pr_id TEXT,
      generated_pr_number TEXT,
      generated_po_id TEXT,
      generated_po_number TEXT,
      generated_pos_json TEXT,
      executed_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (plan_id) REFERENCES procurement_plans(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS procurement_plan_items (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      wave_id TEXT NOT NULL,
      wave_number INTEGER NOT NULL,
      item_id TEXT NOT NULL,
      item_code TEXT,
      item_name TEXT NOT NULL,
      dimension TEXT,
      spec TEXT,
      uom TEXT DEFAULT 'PCS',
      total_project_qty REAL NOT NULL,
      allocated_wave_qty REAL NOT NULL,
      unit_price REAL DEFAULT 0,
      subtotal_cost REAL DEFAULT 0,
      lead_time_days INTEGER DEFAULT 4,
      process_step_name TEXT,
      step_sequence INTEGER DEFAULT 1,
      bop_step_id TEXT,
      station_id TEXT,
      station_name TEXT,
      bom_id TEXT,
      priority_tier TEXT DEFAULT 'CORE_PROCESS',
      priority_score INTEGER DEFAULT 50,
      priority_reason TEXT,
      downstream_process_count INTEGER DEFAULT 1,
      total_process_count INTEGER DEFAULT 1,
      float_hours REAL DEFAULT 0,
      is_priority_manual_override INTEGER DEFAULT 0,
      is_critical_path INTEGER DEFAULT 0,
      process_allocation_fraction REAL DEFAULT 1,
      station_need_date TEXT,
      preferred_supplier_id TEXT,
      preferred_supplier_name TEXT,
      source_pr_id TEXT,
      source_pr_number TEXT,
      source_pr_item_id TEXT,
      generated_po_id TEXT,
      generated_po_number TEXT,
      lot_split_label TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (plan_id) REFERENCES procurement_plans(id) ON DELETE CASCADE,
      FOREIGN KEY (wave_id) REFERENCES procurement_plan_waves(id) ON DELETE CASCADE
    );
  `);

  // Ensure columns on existing tables for PR locking & Manufacturing Wave tracking
  safeAddColumn("pr_items", "plan_id TEXT");
  safeAddColumn("pr_items", "plan_wave_id TEXT");
  safeAddColumn("pr_items", "parent_pr_item_id TEXT");
  safeAddColumn("pr_items", "wave_number INTEGER");
  safeAddColumn("pr_items", "station_focus TEXT");
  safeAddColumn("pr_items", "lot_split_label TEXT");
  safeAddColumn("pr_items", "preferred_supplier_id TEXT");
  safeAddColumn("pr_items", "preferred_supplier_name TEXT");
  safeAddColumn("pr_items", "original_baseline_qty REAL");

  safeAddColumn("procurement_plans", "wot_lots_per_wave INTEGER DEFAULT 1");
  safeAddColumn("procurement_plans", "master_lot_size INTEGER DEFAULT 10");
  safeAddColumn("procurement_plans", "total_wot_lots INTEGER DEFAULT 1");
  safeAddColumn("procurement_plans", "shift_hours INTEGER DEFAULT 8");
  safeAddColumn("procurement_plans", "factory_factor REAL DEFAULT 85");
  safeAddColumn("procurement_plans", "master_pr_id TEXT");
  safeAddColumn("procurement_plans", "master_pr_number TEXT");
  safeAddColumn("procurement_plans", "revision_note TEXT");
  safeAddColumn("procurement_plans", "revised_by TEXT");
  safeAddColumn("procurement_plans", "revised_at TEXT");
  safeAddColumn("procurement_plans", "partial_delivery_enabled INTEGER DEFAULT 1");
  safeAddColumn("procurement_plans", "wave_strategy TEXT DEFAULT 'OPTIMAL_WAVE'");
  safeAddColumn("procurement_plans", "auto_wave_snapshot_json TEXT");
  safeAddColumn("procurement_plans", "order_deadline TEXT");
  safeAddColumn("procurement_plans", "schedule_source TEXT DEFAULT 'AUTO_OPTIMIZER'");
  safeAddColumn("procurement_plans", "schedule_locked_by TEXT");
  safeAddColumn("procurement_plans", "schedule_locked_at TEXT");

  safeAddColumn("items", "uom_class TEXT DEFAULT 'INTEGER'");
  safeAddColumn("procurement_plan_items", "uom_class TEXT DEFAULT 'INTEGER'");

  safeAddColumn("purchase_requests", "title TEXT");
  safeAddColumn("purchase_requests", "department TEXT");
  safeAddColumn("purchase_requests", "requester_name TEXT");
  safeAddColumn("purchase_requests", "requested_by TEXT");
  safeAddColumn("purchase_requests", "created_by TEXT");
  safeAddColumn("purchase_requests", "notes TEXT");

  safeAddColumn("procurement_plan_waves", "generated_pos_json TEXT");
  safeAddColumn("procurement_plan_waves", "station_id TEXT");
  safeAddColumn("procurement_plan_waves", "station_code TEXT");
  safeAddColumn("procurement_plan_waves", "bop_process_summary TEXT");
  safeAddColumn("procurement_plan_waves", "wot_lot_range TEXT");
  safeAddColumn("procurement_plan_waves", "wot_batch_ratio REAL DEFAULT 1");
  safeAddColumn("procurement_plan_waves", "target_fg_delivery_date TEXT");
  safeAddColumn("procurement_plan_waves", "target_fg_lot_qty REAL DEFAULT 0");
  safeAddColumn("procurement_plan_waves", "fg_delivery_status TEXT DEFAULT 'SCHEDULED'");
  safeAddColumn("procurement_plan_waves", "fgr_id TEXT");
  safeAddColumn("procurement_plan_waves", "fgr_number TEXT");
  safeAddColumn("procurement_plan_waves", "linked_dn_id TEXT");
  safeAddColumn("procurement_plan_waves", "linked_dn_number TEXT");
  safeAddColumn("procurement_plan_waves", "linked_ci_id TEXT");
  safeAddColumn("procurement_plan_waves", "linked_ci_number TEXT");

  safeAddColumn("delivery_notes", "is_partial INTEGER DEFAULT 0");
  safeAddColumn("delivery_notes", "delivery_type TEXT DEFAULT 'FULL'");
  safeAddColumn("delivery_notes", "wave_id TEXT");
  safeAddColumn("delivery_notes", "wave_number INTEGER");
  safeAddColumn("delivery_notes", "wot_lot_range TEXT");
  safeAddColumn("delivery_notes", "fgr_id TEXT");

  safeAddColumn("commercial_invoices", "billing_mode TEXT DEFAULT 'SINGLE_DO'");
  safeAddColumn("commercial_invoices", "consolidated_dn_ids_json TEXT");
  safeAddColumn("commercial_invoices", "consolidated_dn_numbers_json TEXT");
  safeAddColumn("commercial_invoices", "wave_ids_json TEXT");
  safeAddColumn(
    "procurement_plan_waves",
    "priority_focus TEXT DEFAULT 'CRITICAL_MAIN'",
  );
  safeAddColumn(
    "procurement_plan_waves",
    "critical_items_count INTEGER DEFAULT 0",
  );
  safeAddColumn("procurement_plan_waves", "core_items_count INTEGER DEFAULT 0");
  safeAddColumn(
    "procurement_plan_waves",
    "supporting_items_count INTEGER DEFAULT 0",
  );

  safeAddColumn("procurement_plan_items", "generated_po_id TEXT");
  safeAddColumn("procurement_plan_items", "generated_po_number TEXT");
  safeAddColumn("procurement_plan_items", "bop_step_id TEXT");
  safeAddColumn("procurement_plan_items", "station_id TEXT");
  safeAddColumn("procurement_plan_items", "station_name TEXT");
  safeAddColumn("procurement_plan_items", "bom_id TEXT");
  safeAddColumn(
    "procurement_plan_items",
    "priority_tier TEXT DEFAULT 'CORE_PROCESS'",
  );
  safeAddColumn(
    "procurement_plan_items",
    "priority_score INTEGER DEFAULT 50",
  );
  safeAddColumn("procurement_plan_items", "priority_reason TEXT");
  safeAddColumn(
    "procurement_plan_items",
    "downstream_process_count INTEGER DEFAULT 1",
  );
  safeAddColumn(
    "procurement_plan_items",
    "total_process_count INTEGER DEFAULT 1",
  );
  safeAddColumn("procurement_plan_items", "float_hours REAL DEFAULT 0");
  safeAddColumn(
    "procurement_plan_items",
    "is_priority_manual_override INTEGER DEFAULT 0",
  );
  safeAddColumn("procurement_plan_items", "is_critical_path INTEGER DEFAULT 0");
  safeAddColumn("procurement_plan_items", "moq REAL DEFAULT 1");
  safeAddColumn("procurement_plan_items", "net_required_qty REAL");
  safeAddColumn("procurement_plan_items", "moq_surplus_qty REAL DEFAULT 0");
  safeAddColumn("suppliers", "lead_time_days INTEGER");
  safeAddColumn("items", "moq REAL DEFAULT 1");
  safeAddColumn("items", "lot_sizing_policy TEXT DEFAULT 'MOQ_MULTIPLE'");
  safeAddColumn("items", "order_multiple REAL DEFAULT 1");
  safeAddColumn("items", "fixed_lot_qty REAL DEFAULT 0");
  safeAddColumn("item_supplier_prices", "lead_time_days INTEGER");
  safeAddColumn("item_supplier_prices", "moq REAL DEFAULT 1");
  safeAddColumn("item_supplier_prices", "is_preferred INTEGER DEFAULT 0");
  safeAddColumn("item_supplier_prices", "order_multiple REAL DEFAULT 1");
  safeAddColumn("item_supplier_prices", "lot_sizing_policy TEXT");
  safeAddColumn("item_supplier_prices", "created_at DATETIME");
  safeAddColumn(
    "procurement_plan_waves",
    "feasible_order_date TEXT",
  );
  safeAddColumn(
    "procurement_plan_waves",
    "feasible_arrival_date TEXT",
  );
  safeAddColumn(
    "procurement_plan_waves",
    "bottleneck_delay_days INTEGER DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_waves",
    "is_expedite_required INTEGER DEFAULT 0",
  );
  safeAddColumn("procurement_plan_waves", "supplier_id TEXT");
  safeAddColumn("procurement_plan_waves", "supplier_name TEXT");
  safeAddColumn("procurement_plan_waves", "material_summary TEXT");
  safeAddColumn("procurement_plan_waves", "order_window_label TEXT");
  safeAddColumn("procurement_plan_waves", "qc_ready_date TEXT");
  safeAddColumn("procurement_plan_waves", "qc_buffer_days INTEGER DEFAULT 1");
  safeAddColumn(
    "procurement_plan_waves",
    "schedule_source TEXT DEFAULT 'BOP_CPM'",
  );
  safeAddColumn(
    "procurement_plan_items",
    "process_allocation_fraction REAL DEFAULT 1",
  );
  safeAddColumn("procurement_plan_items", "station_need_date TEXT");
  safeAddColumn("procurement_plan_items", "feasible_delivery_date TEXT");
  safeAddColumn(
    "procurement_plan_items",
    "delay_gap_days INTEGER DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_items",
    "is_expedite_required INTEGER DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_items",
    "lot_sizing_policy TEXT DEFAULT 'MOQ_MULTIPLE'",
  );
  safeAddColumn(
    "procurement_plan_items",
    "safety_stock_qty REAL DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_items",
    "open_po_credit_qty REAL DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_items",
    "contention_shortfall_qty REAL DEFAULT 0",
  );
  safeAddColumn(
    "procurement_plan_items",
    "nettable_free_stock_qty REAL DEFAULT 0",
  );
  safeAddColumn("pr_items", "feasible_delivery_date TEXT");
  safeAddColumn("pr_items", "target_need_date TEXT");
  safeAddColumn("pr_items", "delay_gap_days INTEGER DEFAULT 0");
  safeAddColumn("pr_items", "is_expedite_required INTEGER DEFAULT 0");
  safeAddColumn("pr_items", "consolidated_sources_json TEXT");
  safeAddColumn("pr_items", "lot_sizing_policy TEXT");

  safeAddColumn(
    "procurement_plan_items",
    "price_source TEXT DEFAULT 'SUPPLIER_PRICE_MATRIX'",
  );
  safeAddColumn("procurement_plan_items", "price_as_of TEXT");
  safeAddColumn("procurement_plan_items", "is_rfq INTEGER DEFAULT 0");
  safeAddColumn("procurement_plan_items", "pre_ssot_snapshot_json TEXT");
  safeAddColumn("procurement_plans", "rfq_items_count INTEGER DEFAULT 0");
  safeAddColumn("procurement_plans", "is_budget_final INTEGER DEFAULT 1");
  safeAddColumn("procurement_plans", "ssot_migrated_at TEXT");
  safeAddColumn("procurement_plans", "pre_migration_snapshot_json TEXT");
  safeAddColumn("procurement_plans", "schedule_version_id TEXT");
  safeAddColumn("procurement_plans", "input_hash TEXT");

  // Automatically reset any legacy Warehouse/Finance Sweetspot plans to 0
  // and unlock their PR items back to the active queue for the Manufacturing Wave engine
  try {
    const legacyPlans = db
      .prepare(
        `SELECT id FROM procurement_plans
         WHERE strategy_mode IN ('HYBRID_SWEETSPOT', 'LOT_SPLITTING', 'STATION_SEQUENCE')
           AND status != 'ARCHIVED'`,
      )
      .all() as { id: string }[];

    if (legacyPlans.length > 0) {
      db.transaction(() => {
        for (const lp of legacyPlans) {
          rollbackPrItemsForPlanOrWave({ planId: lp.id });
          db.prepare(
            "UPDATE procurement_plans SET status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(lp.id);
        }
      })();
    }
  } catch (_err) {
    // Ignore during early table bootstrap
  }
}

export function addDaysIso(baseDateStr: string, days: number): string {
  return addWorkingDaysIso(baseDateStr, days);
}

export function daysBetweenIso(startIso: string, endIso: string): number {
  return workingDaysBetweenIso(startIso, endIso);
}

export function normalizeStrategyMode(raw?: string): ManufacturingStrategyMode {
  if (raw === "BOP_PROCESS_SEQUENCE" || raw === "STATION_SEQUENCE") {
    return "BOP_PROCESS_SEQUENCE";
  }
  if (raw === "WOT_BATCH_CADENCE" || raw === "LOT_SPLITTING") {
    return "WOT_BATCH_CADENCE";
  }
  return "BOP_STAGE_AND_WOT_LOT";
}

export function normalizePriorityTier(raw?: string): ManufacturingPriorityTier {
  if (raw === "CRITICAL_MAIN") return "CRITICAL_MAIN";
  if (raw === "SUPPORTING") return "SUPPORTING";
  return "CORE_PROCESS";
}

export function priorityRank(tier: ManufacturingPriorityTier): number {
  if (tier === "CRITICAL_MAIN") return 1;
  if (tier === "CORE_PROCESS") return 2;
  return 3;
}

export function generateNextPlanCode(): string {
  const year = new Date().getFullYear();
  const countRow = db
    .prepare("SELECT COUNT(*) as c FROM procurement_plans")
    .get() as { c: number };
  const seq = (countRow?.c || 0) + 1;
  return `PPLAN-${year}-${String(seq).padStart(3, "0")}`;
}

export function reconcileWaveAndPlanLifecycleByWaveId(waveId: string) {
  if (!waveId) return;
  const wave = db
    .prepare("SELECT * FROM procurement_plan_waves WHERE id = ?")
    .get(waveId) as any;
  if (!wave) return;

  const waveItems = db
    .prepare("SELECT * FROM procurement_plan_items WHERE wave_id = ?")
    .all(waveId) as any[];

  // Sync any PO generated via Design Requests (PR -> PO) back onto procurement_plan_items
  for (const wItem of waveItems) {
    if (!wItem.generated_po_id && wItem.source_pr_item_id) {
      const prItemRow = db
        .prepare(
          `SELECT pri.po_id, po.po_number, po.status, po.archived, po.archived_at
           FROM pr_items pri
           LEFT JOIN purchase_orders po ON pri.po_id = po.id
           WHERE pri.id = ? AND pri.po_id IS NOT NULL`,
        )
        .get(wItem.source_pr_item_id) as any;
      if (
        prItemRow?.po_id &&
        prItemRow.status !== "CANCELLED" &&
        Number(prItemRow.archived || 0) === 0 &&
        !prItemRow.archived_at
      ) {
        db.prepare(
          `UPDATE procurement_plan_items
           SET generated_po_id = ?,
               generated_po_number = ?
           WHERE id = ?`,
        ).run(prItemRow.po_id, prItemRow.po_number || null, wItem.id);
        wItem.generated_po_id = prItemRow.po_id;
        wItem.generated_po_number = prItemRow.po_number || null;
      }
    }

    if (wItem.generated_po_id) {
      const poRow = db
        .prepare(
          "SELECT id, po_number, status, archived, archived_at FROM purchase_orders WHERE id = ?",
        )
        .get(wItem.generated_po_id) as any;
      if (
        !poRow ||
        poRow.status === "CANCELLED" ||
        Number(poRow.archived || 0) === 1 ||
        Boolean(poRow.archived_at)
      ) {
        db.prepare(
          `UPDATE procurement_plan_items
           SET generated_po_id = NULL,
               generated_po_number = NULL
           WHERE id = ?`,
        ).run(wItem.id);
        wItem.generated_po_id = null;
        wItem.generated_po_number = null;
      }
    }
  }

  const activePoIds = Array.from(
    new Set(waveItems.map((it) => it.generated_po_id).filter(Boolean)),
  ) as string[];

  if (activePoIds.length === 0 && wave.generated_po_id) {
    const directPo = db
      .prepare(
        "SELECT id, status, archived, archived_at FROM purchase_orders WHERE id = ?",
      )
      .get(wave.generated_po_id) as any;
    if (
      directPo &&
      directPo.status !== "CANCELLED" &&
      Number(directPo.archived || 0) === 0 &&
      !directPo.archived_at
    ) {
      activePoIds.push(directPo.id);
    }
  }

  // Check active PRs linked to this wave (Design Request integration)
  const linkedPrIds = Array.from(
    new Set([
      ...(wave.generated_pr_id ? [wave.generated_pr_id] : []),
      ...waveItems.map((it) => it.source_pr_id).filter(Boolean),
    ]),
  ) as string[];

  let activePrRows: any[] = [];
  if (linkedPrIds.length > 0) {
    const prPlaceholders = linkedPrIds.map(() => "?").join(",");
    activePrRows = db
      .prepare(
        `SELECT id, pr_number, status, revision_note, archived
         FROM purchase_requests
         WHERE id IN (${prPlaceholders})
           AND status != 'CANCELLED'
           AND COALESCE(archived, 0) = 0`,
      )
      .all(...linkedPrIds) as any[];
  }

  if (activePoIds.length === 0) {
    if (activePrRows.length > 0 && wave.generated_pr_id) {
      const anyRevision = activePrRows.some(
        (pr) => String(pr.status || "").toUpperCase() === "REVISION",
      );
      const anyAuthorized = activePrRows.some((pr) =>
        ["AUTHORIZED", "APPROVED", "ORDERED", "PARTIAL_ORDERED"].includes(
          String(pr.status || "").toUpperCase(),
        ),
      );
      const nextPrWaveStatus = anyRevision
        ? "REVISION"
        : anyAuthorized
          ? "PR_AUTHORIZED"
          : "PR_DRAFTED";
      const prNums = activePrRows.map((p) => p.pr_number).join(", ");
      db.prepare(
        `UPDATE procurement_plan_waves
         SET status = ?,
             generated_pr_id = ?,
             generated_pr_number = ?,
             generated_po_id = NULL,
             generated_po_number = NULL,
             generated_pos_json = NULL
         WHERE id = ?`,
      ).run(
        nextPrWaveStatus,
        activePrRows[0].id,
        prNums || wave.generated_pr_number || null,
        waveId,
      );
    } else {
      db.prepare(
        `UPDATE procurement_plan_waves
         SET status = 'PLANNED',
             generated_po_id = NULL,
             generated_po_number = NULL,
             generated_pos_json = NULL,
             executed_at = NULL
         WHERE id = ?`,
      ).run(waveId);
    }
  } else {
    const placeholders = activePoIds.map(() => "?").join(",");
    const activePoRows = db
      .prepare(
        `SELECT id, po_number, supplier_id, supplier_name, status, grand_total, total_amount
         FROM purchase_orders
         WHERE id IN (${placeholders})
           AND status != 'CANCELLED'
           AND COALESCE(archived, 0) = 0
           AND archived_at IS NULL`,
      )
      .all(...activePoIds) as any[];

    if (activePoRows.length === 0) {
      db.prepare(
        `UPDATE procurement_plan_waves
         SET status = 'PLANNED',
             generated_po_id = NULL,
             generated_po_number = NULL,
             generated_pos_json = NULL,
             executed_at = NULL
         WHERE id = ?`,
      ).run(waveId);
    } else {
      const posSummary = activePoRows.map((po) => ({
        po_id: po.id,
        po_number: po.po_number,
        supplier_id: po.supplier_id || null,
        supplier_name: po.supplier_name || "Supplier",
        status: po.status,
        item_count: waveItems.filter((it) => it.generated_po_id === po.id)
          .length,
        grand_total: Number(po.grand_total || po.total_amount || 0),
      }));

      const allItemsHaveActivePo =
        waveItems.length > 0 &&
        waveItems.every((it) =>
          activePoRows.some((po) => po.id === it.generated_po_id),
        );

      const allPosReceived =
        allItemsHaveActivePo &&
        activePoRows.every((po) =>
          ["RECEIVED", "FINISHED"].includes(String(po.status).toUpperCase()),
        );
      const anyPoReceivedOrPartial = activePoRows.some((po) =>
        ["PARTIAL", "RECEIVED", "FINISHED"].includes(
          String(po.status).toUpperCase(),
        ),
      );
      const allPosIssuedOrBeyond =
        allItemsHaveActivePo &&
        activePoRows.every((po) =>
          ["ISSUED", "PARTIAL", "RECEIVED", "FINISHED"].includes(
            String(po.status).toUpperCase(),
          ),
        );

      let nextWaveStatus = "PO_DRAFTED";
      if (allPosReceived) {
        nextWaveStatus = "GRN_RECEIVED";
      } else if (anyPoReceivedOrPartial) {
        nextWaveStatus = "GRN_PARTIAL";
      } else if (allPosIssuedOrBeyond) {
        nextWaveStatus = "PO_ISSUED";
      }

      db.prepare(
        `UPDATE procurement_plan_waves
         SET status = ?,
             generated_po_id = ?,
             generated_po_number = ?,
             generated_pos_json = ?
         WHERE id = ?`,
      ).run(
        nextWaveStatus,
        posSummary[0]?.po_id || null,
        posSummary.map((p) => p.po_number).join(", ") || null,
        JSON.stringify(posSummary),
        waveId,
      );
    }
  }

  // Reconcile parent plan status
  const planWaves = db
    .prepare(
      "SELECT status FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC",
    )
    .all(wave.plan_id) as { status: string }[];

  if (planWaves.length > 0) {
    const anyRevision = planWaves.some((w) => w.status === "REVISION");
    const allPlanned = planWaves.every((w) => w.status === "PLANNED");
    const allGrnReceived = planWaves.every((w) => w.status === "GRN_RECEIVED");
    const anyGrn = planWaves.some(
      (w) => w.status === "GRN_RECEIVED" || w.status === "GRN_PARTIAL",
    );
    const allPoIssuedOrBeyond = planWaves.every((w) =>
      ["PO_ISSUED", "GRN_PARTIAL", "GRN_RECEIVED"].includes(w.status),
    );
    const allPrAuthorizedOrBeyond = planWaves.every((w) =>
      ["PR_AUTHORIZED", "PO_DRAFTED", "PO_ISSUED", "GRN_PARTIAL", "GRN_RECEIVED"].includes(
        w.status,
      ),
    );
    const allPrPushedOrBeyond = planWaves.every((w) => w.status !== "PLANNED");

    let nextPlanStatus = "ACTIVE";
    if (anyRevision) {
      nextPlanStatus = "REVISION";
    } else if (allPlanned) {
      nextPlanStatus = "ACTIVE";
    } else if (allGrnReceived) {
      nextPlanStatus = "GRN_RECEIVED";
    } else if (anyGrn) {
      nextPlanStatus = "GRN_PARTIAL";
    } else if (allPoIssuedOrBeyond) {
      nextPlanStatus = "PO_ISSUED";
    } else if (allPrAuthorizedOrBeyond) {
      nextPlanStatus = "PR_AUTHORIZED";
    } else if (allPrPushedOrBeyond) {
      nextPlanStatus = "PR_SYNCED";
    } else {
      nextPlanStatus = "PARTIAL_EXECUTED";
    }

    const revNoteFromPr = activePrRows.find((pr) => pr.revision_note)?.revision_note || null;
    if (nextPlanStatus === "REVISION" && revNoteFromPr) {
      db.prepare(
        `UPDATE procurement_plans
         SET status = ?,
             revision_note = COALESCE(revision_note, ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status != 'ARCHIVED'`,
      ).run(nextPlanStatus, revNoteFromPr, wave.plan_id);
    } else {
      db.prepare(
        `UPDATE procurement_plans
         SET status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status != 'ARCHIVED'`,
      ).run(nextPlanStatus, wave.plan_id);
    }
  }
}

export function reconcileWaveAndPlanLifecycleByPo(poId: string) {
  if (!poId) return;
  try {
    ensureProcurementPlanSchema();
    const waveIds = new Set<string>();

    const fromPlanItems = db
      .prepare(
        "SELECT DISTINCT wave_id FROM procurement_plan_items WHERE generated_po_id = ?",
      )
      .all(poId) as { wave_id: string }[];
    fromPlanItems.forEach((r) => {
      if (r.wave_id) waveIds.add(r.wave_id);
    });

    const fromWaves = db
      .prepare(
        "SELECT id FROM procurement_plan_waves WHERE generated_po_id = ? OR generated_pos_json LIKE ?",
      )
      .all(poId, `%${poId}%`) as { id: string }[];
    fromWaves.forEach((r) => {
      if (r.id) waveIds.add(r.id);
    });

    const fromPrItems = db
      .prepare(
        "SELECT DISTINCT plan_wave_id FROM pr_items WHERE po_id = ? AND plan_wave_id IS NOT NULL",
      )
      .all(poId) as { plan_wave_id: string }[];
    fromPrItems.forEach((r) => {
      if (r.plan_wave_id) waveIds.add(r.plan_wave_id);
    });

    const fromConsolidatedPlanItems = db
      .prepare(
        `SELECT DISTINCT ppi.wave_id
         FROM procurement_plan_items ppi
         JOIN pr_items pri ON ppi.source_pr_item_id = pri.id
         WHERE pri.po_id = ?`,
      )
      .all(poId) as { wave_id: string }[];
    fromConsolidatedPlanItems.forEach((r) => {
      if (r.wave_id) waveIds.add(r.wave_id);
    });

    for (const wId of waveIds) {
      reconcileWaveAndPlanLifecycleByWaveId(wId);
    }
  } catch (err) {
    console.warn("Failed to reconcile wave lifecycle by PO:", err);
  }
}

export function rollbackPrItemsForPlanOrWave(options: {
  planId?: string;
  poId?: string;
}) {
  const { planId, poId } = options;
  if (!planId && !poId) return;

  const affectedItems = planId
    ? (db
        .prepare(
          "SELECT * FROM pr_items WHERE plan_id = ? AND po_id IS NULL ORDER BY rowid ASC",
        )
        .all(planId) as any[])
    : (db
        .prepare("SELECT * FROM pr_items WHERE po_id = ? ORDER BY rowid ASC")
        .all(poId) as any[]);

  const touchedPrIds = new Set<string>();
  const touchedWaveIds = new Set<string>();

  if (poId) {
    const waveRefs = db
      .prepare(
        `SELECT DISTINCT wave_id FROM procurement_plan_items WHERE generated_po_id = ?
         UNION
         SELECT id as wave_id FROM procurement_plan_waves WHERE generated_po_id = ? OR generated_pos_json LIKE ?`,
      )
      .all(poId, poId, `%${poId}%`) as { wave_id: string }[];
    waveRefs.forEach((r) => {
      if (r.wave_id) touchedWaveIds.add(r.wave_id);
    });
  }

  for (const item of affectedItems) {
    touchedPrIds.add(item.pr_id);

    if (poId && !planId && item.plan_id && item.plan_wave_id) {
      const parentPlan = db
        .prepare("SELECT id, status FROM procurement_plans WHERE id = ?")
        .get(item.plan_id) as { id: string; status: string } | undefined;

      if (parentPlan && parentPlan.status !== "ARCHIVED") {
        db.prepare("UPDATE pr_items SET po_id = NULL WHERE id = ?").run(
          item.id,
        );
        db.prepare(
          `UPDATE procurement_plan_items
           SET generated_po_id = NULL,
               generated_po_number = NULL
           WHERE source_pr_item_id = ? OR (wave_id = ? AND generated_po_id = ?)`,
        ).run(item.id, item.plan_wave_id, poId);
        touchedWaveIds.add(item.plan_wave_id);
        continue;
      }
    }

    const parentId = item.parent_pr_item_id;

    if (parentId && parentId !== item.id) {
      const targetMergeRow = db
        .prepare(
          `SELECT * FROM pr_items
           WHERE (id = ? OR parent_pr_item_id = ?)
             AND id != ?
             AND po_id IS NULL
             AND plan_id IS NULL
           LIMIT 1`,
        )
        .get(parentId, parentId, item.id) as any;

      if (targetMergeRow) {
        const mergedQty = Number(
          (Number(targetMergeRow.qty || 0) + Number(item.qty || 0)).toFixed(4),
        );
        db.prepare("UPDATE pr_items SET qty = ? WHERE id = ?").run(
          mergedQty,
          targetMergeRow.id,
        );
        db.prepare("DELETE FROM pr_items WHERE id = ?").run(item.id);
        continue;
      }
    }

    db.prepare(
      `UPDATE pr_items
       SET po_id = NULL,
           plan_id = NULL,
           plan_wave_id = NULL
       WHERE id = ?`,
    ).run(item.id);
  }

  for (const wId of touchedWaveIds) {
    reconcileWaveAndPlanLifecycleByWaveId(wId);
  }

  for (const prId of touchedPrIds) {
    const unlockedRows = db
      .prepare(
        `SELECT * FROM pr_items
         WHERE pr_id = ? AND po_id IS NULL AND plan_id IS NULL
         ORDER BY CASE WHEN parent_pr_item_id IS NULL THEN 0 ELSE 1 END ASC`,
      )
      .all(prId) as any[];

    const byGroupKey = new Map<string, any>();
    for (const r of unlockedRows) {
      const groupKey = r.parent_pr_item_id || r.id;
      const existing = byGroupKey.get(groupKey);
      if (!existing) {
        byGroupKey.set(groupKey, r);
      } else {
        const nextQty = Number(
          (Number(existing.qty || 0) + Number(r.qty || 0)).toFixed(4),
        );
        db.prepare(
          "UPDATE pr_items SET qty = ?, parent_pr_item_id = NULL WHERE id = ?",
        ).run(nextQty, existing.id);
        db.prepare("DELETE FROM pr_items WHERE id = ?").run(r.id);
        existing.qty = nextQty;
      }
    }

    const orderedCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM pr_items WHERE pr_id = ? AND po_id IS NOT NULL",
        )
        .get(prId) as { c: number }
    ).c;

    const plannedCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM pr_items WHERE pr_id = ? AND po_id IS NULL AND plan_id IS NOT NULL",
        )
        .get(prId) as { c: number }
    ).c;

    db.prepare("UPDATE purchase_requests SET status = ? WHERE id = ?").run(
      orderedCount > 0 || plannedCount > 0 ? "PARTIAL_ORDERED" : "AUTHORIZED",
      prId,
    );
  }
}

export interface BopStepScheduleNode {
  step_id: string;
  step_sequence: number;
  process_name: string;
  node_type: "PROCESS" | "PRODUCT";
  station_id: string;
  station_code: string;
  station_name: string;
  station_cluster_seq: number;
  predecessor_ids: string[];
  wot_duration_hours: number;
  es_wot_hours: number;
  ef_wot_hours: number;
  float_wot_hours: number;
  is_critical_path: boolean;
  is_root_step: boolean;
  dag_depth: number;
  downstream_process_count: number;
  total_process_count: number;
  station_start_offset_days: number;
  station_start_date: string;
}

export interface ManufacturingProcessAllocation {
  bop_step_id: string;
  step_sequence: number;
  process_step_name: string;
  product_node_id?: string | null;
  product_node_name?: string | null;
  consuming_process_name?: string | null;
  station_id: string;
  station_code: string;
  station_name: string;
  station_cluster_seq: number;
  fraction: number;
  is_critical_path: boolean;
  is_root_step: boolean;
  dag_depth: number;
  float_wot_hours: number;
  downstream_process_count: number;
  total_process_count: number;
  station_start_date: string;
  station_start_offset_days: number;
}

export interface UnallocatedBomGateItem {
  bom_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  gross_bom_qty: number;
  allocated_fraction: number;
  unallocated_qty: number;
}

export interface RawCandidateItem {
  item_id: string;
  item_code: string;
  item_name: string;
  category: string;
  dimension: string;
  spec: string;
  uom: string;
  uom_class?: string;
  qty: number;
  bom_required_qty: number;
  gross_bom_qty?: number;
  warehouse_free_qty?: number;
  project_allocated_qty?: number;
  existing_pr_qty?: number;
  net_shortage_qty?: number;
  source_origin?: "PR_QUEUE" | "BOM_MRP";
  unit_price: number;
  is_rfq?: boolean;
  price_source?: "SUPPLIER_PRICE_MATRIX" | "RFQ_UNPRICED";
  price_as_of?: string | null;
  price_remark?: string | null;
  lead_time_days: number;
  moq?: number;
  lot_sizing_policy?: LotSizingPolicy;
  order_multiple?: number;
  fixed_lot_qty?: number;
  safety_stock_qty?: number;
  nettable_free_stock_qty?: number;
  open_po_credit_qty?: number;
  open_po_numbers?: string[];
  earliest_open_po_eta?: string | null;
  contention_shortfall_qty?: number;
  contended_by_projects?: string[];
  bom_id: string | null;
  product_node_id?: string | null;
  product_node_name?: string | null;
  consuming_process_name?: string | null;
  bop_step_id: string | null;
  process_step_name: string;
  step_sequence: number;
  station_id: string;
  station_code: string;
  station_name: string;
  station_cluster_seq: number;
  station_start_date: string;
  station_start_offset_days: number;
  is_critical_path: boolean;
  is_root_step: boolean;
  float_hours: number;
  downstream_process_count: number;
  total_process_count: number;
  priority_tier: ManufacturingPriorityTier;
  priority_score: number;
  priority_reason: string;
  is_priority_manual_override: boolean;
  process_allocation_fraction: number;
  process_allocations: ManufacturingProcessAllocation[];
  preferred_supplier_id: string | null;
  preferred_supplier_name: string | null;
  source_pr_id: string;
  source_pr_number: string;
  source_pr_item_id: string;
  expected_delivery_date: string | null;
}

/**
 * Queries `item_supplier_prices` for a single item and resolves the authoritative SSOT unit price.
 * Strictly returns unit_price: 0 and is_rfq: true when no supplier quote > 0 exists.
 */
export function resolveSsotPriceFromDb(
  itemId: string,
  preferredSupplierId?: string | null,
  qty?: number | null,
): ResolvedSsotPrice {
  const rows = db
    .prepare(
      `SELECT isp.item_id, isp.supplier_id, s.name as supplier_name,
              isp.unit_price, isp.moq, isp.order_multiple, isp.lot_sizing_policy,
              isp.lead_time_days, s.lead_time_days as supplier_lead_time_days,
              isp.is_preferred, isp.updated_at, isp.updated_at AS created_at
       FROM item_supplier_prices isp
       LEFT JOIN suppliers s ON s.id = isp.supplier_id
       WHERE isp.item_id = ?`,
    )
    .all(itemId) as SupplierPriceRecord[];

  return resolveItemUnitPrice(itemId, rows, preferredSupplierId, qty);
}

/**
 * Validates that every item in a PR/PO/Procurement list has an active SSOT quote in `item_supplier_prices`.
 * Used to hard-block PR/PO authorization when RFQ items exist.
 */
export function findUnpricedRfqItems(
  items: Array<{
    item_id: string;
    supplier_id?: string | null;
    qty?: number | null;
    item_code?: string | null;
    item_name?: string | null;
  }>,
): Array<{
  item_id: string;
  item_code: string;
  item_name: string;
  resolved: ResolvedSsotPrice;
}> {
  const unpriced: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    resolved: ResolvedSsotPrice;
  }> = [];
  const seen = new Set<string>();

  for (const row of items) {
    if (!row.item_id || seen.has(String(row.item_id))) continue;
    seen.add(String(row.item_id));
    const resolved = resolveSsotPriceFromDb(row.item_id, row.supplier_id, row.qty);
    if (resolved.is_rfq || resolved.unit_price <= 0) {
      let code = row.item_code || "";
      let name = row.item_name || "";
      if (!code || !name) {
        const meta = db
          .prepare("SELECT item_code, name FROM items WHERE id = ?")
          .get(row.item_id) as { item_code?: string; name?: string } | undefined;
        code = code || meta?.item_code || row.item_id;
        name = name || meta?.name || "Material Item";
      }
      unpriced.push({
        item_id: row.item_id,
        item_code: code,
        item_name: name,
        resolved,
      });
    }
  }
  return unpriced;
}

/**
 * Safe auto-sync for saved Procurement Plans onto live `item_supplier_prices` SSOT.
 * Captures a pre-migration audit snapshot JSON once before mutating legacy unit prices,
 * updates RFQ flags & subtotals, and refreshes plan budget roll-ups.
 */
export function syncPlanItemsSsotPricingAndAudit(planId: string) {
  if (!planId) return null;
  const plan = db
    .prepare("SELECT * FROM procurement_plans WHERE id = ?")
    .get(planId) as any;
  if (!plan || plan.status === "ARCHIVED") return null;

  const planItems = db
    .prepare("SELECT * FROM procurement_plan_items WHERE plan_id = ?")
    .all(planId) as any[];
  const waves = db
    .prepare("SELECT * FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC")
    .all(planId) as any[];

  if (planItems.length === 0) return { rfq_items_count: 0, is_budget_final: true };

  const shouldCapturePlanSnapshot = !plan.ssot_migrated_at;
  const snapshotItems: any[] = [];
  let changedCount = 0;

  db.transaction(() => {
    for (const pItem of planItems) {
      const ssot = resolveSsotPriceFromDb(
        pItem.item_id,
        pItem.preferred_supplier_id,
        pItem.allocated_wave_qty,
      );
      const oldPrice = Number(pItem.unit_price || 0);
      const nextPrice = ssot.is_rfq ? 0 : ssot.unit_price;
      const nextSubtotal = Math.round(Number(pItem.allocated_wave_qty || 0) * nextPrice);
      const nextIsRfq = ssot.is_rfq ? 1 : 0;

      if (shouldCapturePlanSnapshot) {
        snapshotItems.push({
          id: pItem.id,
          item_id: pItem.item_id,
          item_code: pItem.item_code,
          old_unit_price: oldPrice,
          old_subtotal_cost: Number(pItem.subtotal_cost || 0),
          new_unit_price: nextPrice,
          new_is_rfq: nextIsRfq,
        });
      }

      if (
        Math.abs(oldPrice - nextPrice) > 1e-4 ||
        Number(pItem.is_rfq || 0) !== nextIsRfq ||
        String(pItem.price_source || "") !== ssot.price_source
      ) {
        changedCount++;
        const itemSnapJson =
          pItem.pre_ssot_snapshot_json ||
          JSON.stringify({
            unit_price: oldPrice,
            subtotal_cost: Number(pItem.subtotal_cost || 0),
            captured_at: new Date().toISOString(),
          });

        db.prepare(
          `UPDATE procurement_plan_items
           SET unit_price = ?,
               subtotal_cost = ?,
               price_source = ?,
               price_as_of = ?,
               is_rfq = ?,
               pre_ssot_snapshot_json = ?,
               preferred_supplier_id = COALESCE(preferred_supplier_id, ?),
               preferred_supplier_name = COALESCE(preferred_supplier_name, ?)
           WHERE id = ?`,
        ).run(
          nextPrice,
          nextSubtotal,
          ssot.price_source,
          ssot.price_as_of,
          nextIsRfq,
          itemSnapJson,
          ssot.supplier_id,
          ssot.supplier_name,
          pItem.id,
        );
      }
    }

    for (const w of waves) {
      const waveCostRow = db
        .prepare("SELECT COALESCE(SUM(subtotal_cost), 0) as total_cost FROM procurement_plan_items WHERE wave_id = ?")
        .get(w.id) as { total_cost: number } | undefined;
      db.prepare("UPDATE procurement_plan_waves SET estimated_cost = ? WHERE id = ?").run(
        Math.round(Number(waveCostRow?.total_cost || 0)),
        w.id,
      );
    }

    const planSummaryRow = db
      .prepare(
        `SELECT COALESCE(SUM(subtotal_cost), 0) as total_budget,
                COUNT(DISTINCT CASE WHEN COALESCE(is_rfq, 0) = 1 THEN item_id END) as rfq_count
         FROM procurement_plan_items WHERE plan_id = ?`,
      )
      .get(planId) as { total_budget: number; rfq_count: number } | undefined;

    const totalBudget = Math.round(Number(planSummaryRow?.total_budget || 0));
    const rfqCount = Number(planSummaryRow?.rfq_count || 0);
    const isFinal = rfqCount === 0 ? 1 : 0;

    if (shouldCapturePlanSnapshot) {
      const planSnapshotJson = JSON.stringify({
        migrated_at: new Date().toISOString(),
        old_total_estimated_budget: Number(plan.total_estimated_budget || 0),
        new_total_estimated_budget: totalBudget,
        changed_items_count: changedCount,
        items: snapshotItems,
      });
      db.prepare(
        `UPDATE procurement_plans
         SET total_estimated_budget = ?,
             rfq_items_count = ?,
             is_budget_final = ?,
             ssot_migrated_at = COALESCE(ssot_migrated_at, CURRENT_TIMESTAMP),
             pre_migration_snapshot_json = COALESCE(pre_migration_snapshot_json, ?)
         WHERE id = ?`,
      ).run(totalBudget, rfqCount, isFinal, planSnapshotJson, planId);
    } else {
      db.prepare(
        `UPDATE procurement_plans
         SET total_estimated_budget = ?,
             rfq_items_count = ?,
             is_budget_final = ?
         WHERE id = ?`,
      ).run(totalBudget, rfqCount, isFinal, planId);
    }
  })();

  if (shouldCapturePlanSnapshot && changedCount > 0) {
    logAudit(
      "System SSOT",
      "AUTO_SYNC_SSOT_PRICING",
      "PROCUREMENT_PLAN",
      planId,
      `Synced ${plan.plan_code} to Pricing & Sourcing SSOT (${changedCount} line(s) updated; snapshot saved).`,
    );
  }

  return { planId, changedCount };
}

/**
 * Computes the complete Manufacturing Context from:
 * 1. Setup & Master Produksi (Station start dates, WOT lot cadence, shift hours, factory factor, CPM)
 * 2. Plant-Wide PR & Project BOM MRP Netting (Gross BOM - Safety Floor - Contention-Aware Free Stock - Open Incoming POs - Project Reservations)
 * 3. Bill of Processes (BOP Product Cards -> Downstream Process Consumers, Critical Path, and Smart Auto-Priority)
 */
export function resolveProjectManufacturingContext(projectId: string): {
  project: any;
  masterSchedule: {
    master_start_date: string;
    master_end_date: string;
    target_order_qty: number;
    master_lot_size: number;
    total_wot_lots: number;
    shift_hours: number;
    factory_factor: number;
    single_wot_critical_hours: number;
    bottleneck_wot_hours: number;
    wot_cadence_days: number;
    production_horizon_days: number;
    takt_summary: {
      takt_time_minutes: number | null;
      bottleneck_effective_ct_minutes: number;
      bottleneck_process_name: string | null;
      bottleneck_station_name: string | null;
      takt_utilization_pct: number;
      takt_status: "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";
      working_days_in_window: number;
      required_daily_output_units: number;
      line_capacity_units_per_day: number;
      min_required_shift_hours_per_day: number;
      recommended_mitigation: string;
    };
  };
  taktSummary: {
    takt_time_minutes: number | null;
    bottleneck_effective_ct_minutes: number;
    bottleneck_process_name: string | null;
    bottleneck_station_name: string | null;
    takt_utilization_pct: number;
    takt_status: "OPTIMAL" | "TIGHT" | "CAPACITY_DEFICIT";
    working_days_in_window: number;
    required_daily_output_units: number;
    line_capacity_units_per_day: number;
    min_required_shift_hours_per_day: number;
    recommended_mitigation: string;
  };
  mrpSummary: {
    total_bom_items: number;
    gross_bom_total_qty: number;
    warehouse_free_usable_qty: number;
    project_allocated_qty: number;
    existing_pr_qty: number;
    net_shortage_qty: number;
    safety_stock_floor_qty: number;
    open_po_scheduled_qty: number;
    contended_stock_items_count: number;
    contended_items: Array<{
      item_id: string;
      item_code: string;
      item_name: string;
      free_stock: number;
      safety_stock: number;
      contended_by_earlier_projects_qty: number;
      nettable_for_this_project_qty: number;
      earlier_projects: string[];
    }>;
    open_po_items: Array<{
      item_id: string;
      item_code: string;
      item_name: string;
      open_po_qty: number;
      earliest_eta: string | null;
      po_numbers: string[];
    }>;
    bom_to_bop_allocation_pct: number;
    source_mode: "BOM_MRP" | "PR_QUEUE" | "HYBRID";
    unallocated_bom_items: UnallocatedBomGateItem[];
  };
  bopSteps: any[];
  stepSchedules: BopStepScheduleNode[];
  stationClusters: {
    station_id: string;
    station_code: string;
    station_name: string;
    cluster_sequence: number;
    start_date: string;
    start_offset_days: number;
    wot_hours: number;
    process_names: string[];
  }[];
  items: RawCandidateItem[];
  productionLinkage: {
    schedule_source: "PRODUCTION_PLAN_SYNCED" | "BOP_CPM_FALLBACK";
    synced_steps_count: number;
    total_bop_steps_count: number;
    active_wots_count: number;
    production_lots_count: number;
    active_ndps_count: number;
    overtime_extra_hours: number;
    effective_shift_hours: number;
    earliest_live_task_date: string | null;
  };
} {
  const todayIso = new Date().toISOString().split("T")[0];

  const project =
    (db
      .prepare(
        `SELECT p.*,
                COALESCE(p.spk_number, s.spk_number) as resolved_spk_number,
                COALESCE(NULLIF(p.planned_completion_date, ''), NULLIF(p.due_date, '2099-12-31'), s.target_completion_date, s.due_date) as resolved_end_date
         FROM projects p
         LEFT JOIN spks s ON s.project_id = p.id OR s.spk_number = p.spk_number
         WHERE p.id = ? OR p.spk_number = ?
         LIMIT 1`,
      )
      .get(projectId, projectId) as any) || {
      id: projectId,
      name: projectId === "GENERAL" ? "General Operations" : projectId,
      spk_number: null,
      resolved_spk_number: null,
      start_date: todayIso,
      due_date: null,
      resolved_end_date: null,
      qty: 50,
      lot_size: 10,
      shift_hours: 8,
      factory_factor: 85,
    };

  const actualProjectId = project.id || projectId;
  const spkRef =
    project.resolved_spk_number || project.spk_number || actualProjectId;

  // Live Production Plan linkage: tasks, WOTs, production lots, active NDP downtime, approved overtime
  let liveProductionTasks: any[] = [];
  let liveWotRows: any[] = [];
  let liveProductionLots: any[] = [];
  let activeNdps: any[] = [];
  let extraDailyOvertimeHours = 0;

  try {
    liveProductionTasks = db
      .prepare(
        `SELECT id, task_name, work_center_id, required_hours, start_date, end_date, status
         FROM project_tasks
         WHERE project_id = ?
           AND pr_id IS NULL
           AND task_name NOT LIKE '[Procurement]%'
         ORDER BY start_date ASC`,
      )
      .all(actualProjectId) as any[];
  } catch (_e) {}

  try {
    liveWotRows = db
      .prepare(
        `SELECT id, lot_number, qty, status, current_station_id, current_process_id, started_at, completed_at, created_at
         FROM work_order_tickets
         WHERE project_id = ?
         ORDER BY lot_number ASC, created_at ASC`,
      )
      .all(actualProjectId) as any[];
  } catch (_e) {}

  try {
    liveProductionLots = db
      .prepare(
        `SELECT id, lot_number, target_qty, status, created_at
         FROM production_lots
         WHERE project_id = ? OR spk_id = ?
         ORDER BY lot_number ASC`,
      )
      .all(actualProjectId, spkRef) as any[];
  } catch (_e) {}

  try {
    activeNdps = db
      .prepare(
        `SELECT id, bop_id, estimated_down_hours, down_started_at, status
         FROM notice_to_down_processes
         WHERE project_id = ?
           AND UPPER(COALESCE(status, 'ACTIVE')) IN ('ACTIVE', 'BLOCKED_PENDING_PROCUREMENT')`,
      )
      .all(actualProjectId) as any[];
  } catch (_e) {}

  try {
    const otRow = db
      .prepare(
        `SELECT MAX(day_ot) as max_ot
         FROM (
           SELECT date, SUM(COALESCE(overtime_hours, 0)) as day_ot
           FROM project_overtime_schedules
           WHERE project_id = ? AND UPPER(COALESCE(status, 'APPROVED')) IN ('APPROVED', 'ACTIVE')
           GROUP BY date
         )`,
      )
      .get(actualProjectId) as { max_ot: number | null } | undefined;
    extraDailyOvertimeHours = Math.max(
      0,
      Math.min(6, Number(otRow?.max_ot || 0)),
    );
  } catch (_e) {}

  // 1. Setup & Master Parameters
  const targetOrderQty = Math.max(1, Number(project.qty) || 50);
  const masterLotSize = Math.max(
    1,
    Math.min(targetOrderQty, Number(project.lot_size) || 10),
  );
  const totalWotLots = Math.max(
    1,
    liveProductionLots.length > 0
      ? liveProductionLots.length
      : liveWotRows.length > 0
        ? liveWotRows.length
        : Math.ceil(targetOrderQty / masterLotSize),
  );
  const baseShiftHours = Math.max(1, Number(project.shift_hours) || 8);
  const shiftHours = Math.max(
    1,
    Number((baseShiftHours + extraDailyOvertimeHours).toFixed(2)),
  );
  const factoryFactor = Math.max(20, Number(project.factory_factor) || 85);
  const ffRatio = factoryFactor / 100;

  const validLiveTaskStarts = liveProductionTasks
    .map((t) => (t.start_date ? String(t.start_date).slice(0, 10) : ""))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const earliestLiveTaskDate = validLiveTaskStarts[0] || null;

  const masterStartDate = project.start_date
    ? String(project.start_date).slice(0, 10)
    : earliestLiveTaskDate || todayIso;

  // Purge any ghost BOP-TSK / procurement rows from bill_of_processes for this project
  try {
    db.prepare(
      `DELETE FROM bill_of_processes
       WHERE (project_id = ? OR project_id = ?)
         AND (
           id LIKE 'BOP-TSK-%'
           OR legacy_task_id LIKE 'TSK-%'
           OR process_name LIKE '[Procurement]%'
           OR process_name LIKE 'Materials:%'
           OR process_name LIKE 'Arrival:%'
           OR process_name LIKE 'Material Procurement%'
           OR process_name LIKE 'SPK Material Procurement%'
           OR process_name LIKE 'ECO Procurement Revision%'
         )`,
    ).run(actualProjectId, spkRef);
  } catch (_) {}

  // Fetch stations & clean BOP steps
  const stationsList = db
    .prepare(
      `SELECT id, station_code, station_name, station_sequence, project_id
       FROM project_stations
       WHERE project_id = ? OR project_id = ?
       UNION ALL
       SELECT id, station_code, station_name, station_sequence, project_id
       FROM stations
       WHERE project_id = ? OR project_id = ? OR project_id IS NULL
       ORDER BY station_sequence ASC, station_code ASC`,
    )
    .all(actualProjectId, spkRef, actualProjectId, spkRef) as any[];

  const rawBopSteps = db
    .prepare(
      `SELECT * FROM bill_of_processes
       WHERE project_id = ? OR project_id = ?
       ORDER BY step_sequence ASC`,
    )
    .all(actualProjectId, spkRef) as any[];

  const bopSteps = rawBopSteps.filter((s) => {
    const idStr = String(s?.id || "").trim();
    const legacyStr = String(s?.legacy_task_id || "").trim();
    const nameStr = String(s?.process_name || "").trim();
    if (idStr.startsWith("BOP-TSK-") || legacyStr.startsWith("TSK-")) return false;
    if (
      nameStr.startsWith("[Procurement]") ||
      nameStr.startsWith("Materials:") ||
      nameStr.startsWith("Arrival:") ||
      nameStr.startsWith("Material Procurement") ||
      nameStr.startsWith("SPK Material Procurement") ||
      nameStr.startsWith("ECO Procurement Revision")
    ) {
      return false;
    }
    return true;
  });

  // Fetch Project BOM rows to map bom_id -> item_id, required_qty, priority
  const projectBoms = db
    .prepare(
      `SELECT pb.*, i.item_code, i.name as item_name, i.category as item_category, i.uom
       FROM boms pb
       LEFT JOIN items i ON pb.item_id = i.id
       WHERE pb.project_id = ? OR pb.project_id = ?`,
    )
    .all(actualProjectId, spkRef) as any[];

  const bomById = new Map<string, any>();
  const bomByItemId = new Map<string, any>();
  projectBoms.forEach((b) => {
    if (b.id) bomById.set(String(b.id), b);
    if (b.item_id && !bomByItemId.has(String(b.item_id))) {
      bomByItemId.set(String(b.item_id), b);
    }
  });

  // 2. Build Setup Master CPM & Station Schedule for BOP Steps
  const parsedSteps = bopSteps.map((s, idx) => {
    let preds: string[] = [];
    try {
      preds =
        typeof s.predecessor_ids === "string"
          ? JSON.parse(s.predecessor_ids || "[]")
          : Array.isArray(s.predecessor_ids)
            ? s.predecessor_ids
            : [];
    } catch (_e) {
      preds = [];
    }

    let machineIds: string[] = [];
    try {
      if (Array.isArray(s.assigned_machine_ids)) {
        machineIds = s.assigned_machine_ids.filter(Boolean);
      } else if (typeof s.assigned_machine_ids_json === "string" && s.assigned_machine_ids_json.trim()) {
        const arr = JSON.parse(s.assigned_machine_ids_json);
        if (Array.isArray(arr)) machineIds = arr.filter(Boolean);
      }
    } catch (_e) {}
    if (machineIds.length === 0 && (s.assigned_machine_id || s.machine_id)) {
      machineIds = [String(s.assigned_machine_id || s.machine_id)];
    }

    const nodeType: "PROCESS" | "PRODUCT" =
      String(s.node_type || "PROCESS").toUpperCase() === "PRODUCT"
        ? "PRODUCT"
        : "PROCESS";

    const stId =
      s.station_id ||
      (stationsList.length > 0
        ? stationsList[idx % stationsList.length]?.id
        : `STN-0${(idx % 3) + 1}`);
    const stObj = stationsList.find(
      (st) => st.id === stId || st.station_code === stId,
    );

    const baseCt =
      nodeType === "PRODUCT"
        ? 0
        : Math.max(1, Number(s.cycle_time_minutes) || 20);
    const mCount = Math.max(1, machineIds.length);
    const speedMult =
      mCount > 1
        ? Math.max(1.0, Number(s.machine_efficiency_multiplier) || 1.5)
        : 1.0;
    const compoundDivisor = mCount > 1 ? Math.pow(speedMult, mCount - 1) : 1.0;
    const effectiveCt = baseCt / compoundDivisor / ffRatio;
    const wotDurationHours =
      nodeType === "PRODUCT"
        ? 0
        : Number(((effectiveCt * masterLotSize) / 60).toFixed(2));

    return {
      raw: s,
      step_id: String(s.id),
      step_sequence: Number(s.step_sequence) || idx + 1,
      process_name:
        s.process_name || s.station_name || `Process Step ${idx + 1}`,
      node_type: nodeType,
      station_id: String(stId),
      station_code: String(stObj?.station_code || stId),
      station_name: String(
        stObj?.station_name || s.station_name || s.process_name || `Workstation ${idx + 1}`,
      ),
      predecessor_ids: preds.map(String),
      effective_ct_minutes: nodeType === "PRODUCT" ? 0 : Number(effectiveCt.toFixed(2)),
      wot_duration_hours: nodeType === "PRODUCT" ? 0 : Math.max(0.1, wotDurationHours),
    };
  });

  // Group stations in topological / sequence order (PROCESS nodes only)
  const stationClusterMap = new Map<
    string,
    {
      station_id: string;
      station_code: string;
      station_name: string;
      cluster_sequence: number;
      wot_hours: number;
      process_names: string[];
      earliest_es_hours: number;
    }
  >();
  let clusterSeqCounter = 1;
  parsedSteps.forEach((ps) => {
    if (ps.node_type === "PRODUCT" && parsedSteps.some((x) => x.node_type === "PROCESS")) {
      return;
    }
    if (!stationClusterMap.has(ps.station_id)) {
      stationClusterMap.set(ps.station_id, {
        station_id: ps.station_id,
        station_code: ps.station_code,
        station_name: ps.station_name,
        cluster_sequence: clusterSeqCounter++,
        wot_hours: 0,
        process_names: [],
        earliest_es_hours: Number.POSITIVE_INFINITY,
      });
    }
    const cl = stationClusterMap.get(ps.station_id)!;
    cl.wot_hours = Number((cl.wot_hours + ps.wot_duration_hours).toFixed(2));
    if (!cl.process_names.includes(ps.process_name)) {
      cl.process_names.push(ps.process_name);
    }
  });

  if (stationClusterMap.size === 0) {
    stationClusterMap.set("STN-01", {
      station_id: "STN-01",
      station_code: "STN-01",
      station_name: "Primary Manufacturing Station",
      cluster_sequence: 1,
      wot_hours: 4,
      process_names: ["Cutting & Preparation"],
      earliest_es_hours: 0,
    });
  }

  // Forward pass for ES / EF & DAG Depth using true DAG edges
  const esMap: Record<string, number> = {};
  const efMap: Record<string, number> = {};
  const depthMap: Record<string, number> = {};
  const validStepIds = new Set(parsedSteps.map((s) => s.step_id));
  const hasAnyExplicitEdges = parsedSteps.some((s) =>
    s.predecessor_ids.some((pid) => validStepIds.has(pid)),
  );

  // Multi-pass Bellman-Ford relaxation so out-of-order step_sequence rows still compute exact DAG ES/EF
  parsedSteps.forEach((ps) => {
    esMap[ps.step_id] = 0;
    efMap[ps.step_id] = ps.wot_duration_hours;
    depthMap[ps.step_id] = 0;
  });

  for (let pass = 0; pass < Math.max(1, parsedSteps.length); pass++) {
    let changed = false;
    parsedSteps.forEach((ps, idx) => {
      const validPreds = ps.predecessor_ids.filter((pid) => validStepIds.has(pid));
      const effectivePreds = hasAnyExplicitEdges
        ? validPreds
        : idx > 0
          ? [parsedSteps[idx - 1].step_id]
          : [];

      const maxPredEf =
        effectivePreds.length > 0
          ? Math.max(...effectivePreds.map((pid) => efMap[pid] || 0))
          : 0;
      const maxPredDepth =
        effectivePreds.length > 0
          ? Math.max(...effectivePreds.map((pid) => depthMap[pid] || 0))
          : 0;

      const nextEs = Number(maxPredEf.toFixed(2));
      const nextEf = Number((maxPredEf + ps.wot_duration_hours).toFixed(2));
      const nextDepth = effectivePreds.length > 0 ? maxPredDepth + 1 : 0;

      if (esMap[ps.step_id] !== nextEs || efMap[ps.step_id] !== nextEf) {
        esMap[ps.step_id] = nextEs;
        efMap[ps.step_id] = nextEf;
        depthMap[ps.step_id] = nextDepth;
        changed = true;
      }
    });
    if (!changed) break;
  }

  parsedSteps.forEach((ps) => {
    if (ps.node_type === "PRODUCT") return;
    const cl = stationClusterMap.get(ps.station_id);
    if (cl && esMap[ps.step_id] < cl.earliest_es_hours) {
      cl.earliest_es_hours = esMap[ps.step_id];
    }
  });

  const singleWotCriticalHours =
    Object.values(efMap).length > 0
      ? Math.max(1, ...Object.values(efMap))
      : 8;

  // Backward pass for Critical Path (Float <= 0.05)
  const lfMap: Record<string, number> = {};
  const lsMap: Record<string, number> = {};
  const floatMap: Record<string, number> = {};
  const criticalMap: Record<string, boolean> = {};

  parsedSteps.forEach((ps) => {
    lfMap[ps.step_id] = singleWotCriticalHours;
    lsMap[ps.step_id] = Math.max(0, singleWotCriticalHours - ps.wot_duration_hours);
  });

  for (let pass = 0; pass < Math.max(1, parsedSteps.length); pass++) {
    let changed = false;
    [...parsedSteps].reverse().forEach((ps, revIdx) => {
      const origIdx = parsedSteps.length - 1 - revIdx;
      const explicitSuccs = parsedSteps.filter((other) =>
        other.predecessor_ids.includes(ps.step_id),
      );
      const effectiveSuccs = hasAnyExplicitEdges
        ? explicitSuccs
        : origIdx < parsedSteps.length - 1
          ? [parsedSteps[origIdx + 1]]
          : [];

      const minSuccLs =
        effectiveSuccs.length > 0
          ? Math.min(
              ...effectiveSuccs.map(
                (s) => lsMap[s.step_id] ?? singleWotCriticalHours,
              ),
            )
          : singleWotCriticalHours;

      const nextLf = Number(minSuccLs.toFixed(2));
      const nextLs = Number(
        Math.max(0, minSuccLs - ps.wot_duration_hours).toFixed(2),
      );
      if (lfMap[ps.step_id] !== nextLf || lsMap[ps.step_id] !== nextLs) {
        lfMap[ps.step_id] = nextLf;
        lsMap[ps.step_id] = nextLs;
        changed = true;
      }
    });
    if (!changed) break;
  }

  parsedSteps.forEach((ps) => {
    const flt = Math.max(
      0,
      Number((lsMap[ps.step_id] - esMap[ps.step_id]).toFixed(2)),
    );
    floatMap[ps.step_id] = flt;
    criticalMap[ps.step_id] = flt <= 0.05;
  });

  const stationClustersRaw = Array.from(stationClusterMap.values()).sort(
    (a, b) => a.cluster_sequence - b.cluster_sequence,
  );
  const bottleneckWotHours =
    stationClustersRaw.length > 0
      ? Math.max(...stationClustersRaw.map((c) => c.wot_hours), 2)
      : singleWotCriticalHours;

  const totalNetHours =
    stationClustersRaw.length > 1 && totalWotLots > 1
      ? singleWotCriticalHours + (totalWotLots - 1) * bottleneckWotHours
      : singleWotCriticalHours * totalWotLots;
  const computedEstimatedDays = Math.max(
    1,
    Math.ceil(totalNetHours / shiftHours),
  );

  const masterEndDate =
    project.resolved_end_date &&
    daysBetweenIso(masterStartDate, String(project.resolved_end_date).slice(0, 10)) >= 1
      ? String(project.resolved_end_date).slice(0, 10)
      : addDaysIso(masterStartDate, computedEstimatedDays);

  const productionHorizonDays = Math.max(
    1,
    daysBetweenIso(masterStartDate, masterEndDate),
  );

  const rawTakt = evaluatePpicTaktAndCapacity({
    startDate: masterStartDate,
    dueDate: masterEndDate,
    targetOrderQty,
    shiftHours,
    processes: parsedSteps
      .filter((ps) => ps.node_type !== "PRODUCT" && ps.effective_ct_minutes > 0)
      .map((ps) => ({
        id: ps.step_id,
        processName: ps.process_name,
        stationName: `${ps.station_code} — ${ps.station_name}`,
        effectiveCtMinutes: ps.effective_ct_minutes,
      })),
  });

  const taktSummary = {
    takt_time_minutes: rawTakt.taktTimeMinutes,
    bottleneck_effective_ct_minutes: rawTakt.bottleneckEffectiveCtMinutes,
    bottleneck_process_name: rawTakt.bottleneckProcessName,
    bottleneck_station_name: rawTakt.bottleneckStationName,
    takt_utilization_pct: rawTakt.taktUtilizationPct,
    takt_status: rawTakt.taktStatus,
    working_days_in_window: rawTakt.workingDaysInWindow,
    required_daily_output_units: rawTakt.requiredDailyOutputUnits,
    line_capacity_units_per_day: rawTakt.lineCapacityUnitsPerDay,
    min_required_shift_hours_per_day: rawTakt.minRequiredShiftHoursPerDay,
    recommended_mitigation: rawTakt.recommendedMitigation,
  };

  const totalClusters = Math.max(1, stationClustersRaw.length);
  const wotCadenceDays =
    totalWotLots <= 1
      ? 0
      : Math.max(
          1,
          Number(
            Math.max(
              bottleneckWotHours / shiftHours,
              (productionHorizonDays * 0.65) / Math.max(1, totalWotLots - 1),
            ).toFixed(1),
          ),
        );

  const stationClusters = stationClustersRaw.map((cl, cIdx) => {
    const finiteEs = Number.isFinite(cl.earliest_es_hours)
      ? cl.earliest_es_hours
      : cIdx * (singleWotCriticalHours / totalClusters);
    const cpmOffsetDays = Math.floor(finiteEs / shiftHours);
    const proportionalStageOffsetDays =
      totalClusters > 1 && finiteEs > 0
        ? Math.round(
            (cIdx / Math.max(1, totalClusters)) *
              Math.min(
                productionHorizonDays * 0.55,
                Math.max(totalClusters * 2, singleWotCriticalHours / shiftHours),
              ),
          )
        : cIdx * 2;
    const startOffsetDays = Math.max(cpmOffsetDays, proportionalStageOffsetDays);
    return {
      station_id: cl.station_id,
      station_code: cl.station_code,
      station_name: cl.station_name,
      cluster_sequence: cl.cluster_sequence,
      start_date: addDaysIso(masterStartDate, startOffsetDays),
      start_offset_days: startOffsetDays,
      wot_hours: cl.wot_hours,
      process_names: cl.process_names,
    };
  });

  const clusterLookup = new Map(
    stationClusters.map((c) => [c.station_id, c]),
  );

  // Build downstream adjacency map to count how many PROCESS nodes depend on each step
  const processParsedSteps = parsedSteps.filter(
    (s) => s.node_type === "PROCESS",
  );
  const effectiveProcessList =
    processParsedSteps.length > 0 ? processParsedSteps : parsedSteps;
  const totalProcessCount = Math.max(1, effectiveProcessList.length);

  const succMap = new Map<string, string[]>();
  parsedSteps.forEach((s) => succMap.set(s.step_id, []));
  parsedSteps.forEach((s, idx) => {
    const validPreds = s.predecessor_ids.filter((pid) => validStepIds.has(pid));
    const effectivePreds = hasAnyExplicitEdges
      ? validPreds
      : idx > 0
        ? [parsedSteps[idx - 1].step_id]
        : [];
    effectivePreds.forEach((pid) => {
      if (succMap.has(pid)) {
        succMap.get(pid)!.push(s.step_id);
      }
    });
  });

  const countDownstreamProcesses = (startStepId: string): number => {
    const visited = new Set<string>();
    const queue = [startStepId];
    let guard = 0;
    while (queue.length > 0 && guard < 1000) {
      guard++;
      const curr = queue.shift()!;
      if (!visited.has(curr)) {
        visited.add(curr);
        const nexts = succMap.get(curr) || [];
        for (const nx of nexts) {
          if (!visited.has(nx)) queue.push(nx);
        }
      }
    }
    const impacted = effectiveProcessList.filter((p) =>
      visited.has(p.step_id),
    ).length;
    return Math.max(1, impacted);
  };

  const liveTaskById = new Map<string, any>();
  liveProductionTasks.forEach((t) => {
    if (t.id) liveTaskById.set(String(t.id), t);
  });
  const ndpDelayDaysByBopId = new Map<string, number>();
  activeNdps.forEach((ndp) => {
    if (!ndp.bop_id) return;
    const estHours = Math.max(0, Number(ndp.estimated_down_hours || 0));
    const estDays = estHours > 0 ? Math.max(1, Math.ceil(estHours / shiftHours)) : 1;
    const prev = ndpDelayDaysByBopId.get(String(ndp.bop_id)) || 0;
    ndpDelayDaysByBopId.set(String(ndp.bop_id), Math.max(prev, estDays));
  });

  let syncedStepsCount = 0;

  const stepSchedules: BopStepScheduleNode[] = parsedSteps.map((ps, idx) => {
    const cl =
      clusterLookup.get(ps.station_id) ||
      stationClusters[idx % stationClusters.length];
    const validPreds = ps.predecessor_ids.filter((pid) => validStepIds.has(pid));
    const hasProcessPred = validPreds.some((pid) => {
      const pNode = parsedSteps.find((x) => x.step_id === pid);
      return pNode && pNode.node_type === "PROCESS";
    });
    const isRootStep = !hasProcessPred;
    const stepCpmDays = Math.floor((esMap[ps.step_id] || 0) / shiftHours);
    const fallbackOffsetDays = Math.max(
      cl?.start_offset_days || 0,
      stepCpmDays,
    );
    const cpmStartDate = addDaysIso(masterStartDate, fallbackOffsetDays);

    const matchedLiveTask =
      liveTaskById.get(ps.step_id) ||
      liveProductionTasks.find((t) => {
        const tn = String(t.task_name || "").toLowerCase();
        const pn = String(ps.process_name || "").toLowerCase();
        return pn.length >= 3 && (tn === pn || tn.includes(pn));
      });
    const hasLiveTaskStart =
      matchedLiveTask?.start_date &&
      /^\d{4}-\d{2}-\d{2}/.test(String(matchedLiveTask.start_date));

    let resolvedStartDate = hasLiveTaskStart
      ? snapToWorkingDayIso(String(matchedLiveTask.start_date).slice(0, 10), "NEXT")
      : cpmStartDate;

    if (ps.node_type !== "PRODUCT" && hasLiveTaskStart) {
      syncedStepsCount++;
    }

    const ndpShiftDays = ndpDelayDaysByBopId.get(ps.step_id) || 0;
    if (ndpShiftDays > 0) {
      resolvedStartDate = addDaysIso(resolvedStartDate, ndpShiftDays);
    }

    const resolvedOffsetDays = Math.max(
      0,
      daysBetweenIso(masterStartDate, resolvedStartDate),
    );
    const downstreamProcessCount = countDownstreamProcesses(ps.step_id);
    return {
      step_id: ps.step_id,
      step_sequence: ps.step_sequence,
      process_name: ps.process_name,
      node_type: ps.node_type,
      station_id: cl.station_id,
      station_code: cl.station_code,
      station_name: cl.station_name,
      station_cluster_seq: cl.cluster_sequence,
      predecessor_ids: validPreds,
      wot_duration_hours: ps.wot_duration_hours,
      es_wot_hours: esMap[ps.step_id] || 0,
      ef_wot_hours: efMap[ps.step_id] || 0,
      float_wot_hours: floatMap[ps.step_id] || 0,
      is_critical_path: Boolean(criticalMap[ps.step_id]),
      is_root_step: isRootStep,
      dag_depth: depthMap[ps.step_id] || 0,
      downstream_process_count: downstreamProcessCount,
      total_process_count: totalProcessCount,
      station_start_offset_days: resolvedOffsetDays,
      station_start_date: resolvedStartDate,
    };
  });

  const scheduleSource: "PRODUCTION_PLAN_SYNCED" | "BOP_CPM_FALLBACK" =
    syncedStepsCount > 0 ||
    activeNdps.length > 0 ||
    liveProductionLots.length > 0 ||
    liveWotRows.length > 0
      ? "PRODUCTION_PLAN_SYNCED"
      : "BOP_CPM_FALLBACK";

  const productionLinkage = {
    schedule_source: scheduleSource,
    synced_steps_count: syncedStepsCount,
    total_bop_steps_count: processParsedSteps.length,
    active_wots_count: liveWotRows.length,
    production_lots_count: liveProductionLots.length,
    active_ndps_count: activeNdps.length,
    overtime_extra_hours: extraDailyOvertimeHours,
    effective_shift_hours: shiftHours,
    earliest_live_task_date: earliestLiveTaskDate,
  };

  const stepScheduleById = new Map(
    stepSchedules.map((s) => [s.step_id, s]),
  );

  // 3. Map BOM / Item Allocations across BOP Product Cards (e.g. M-A -> Process A, M-B -> Process B)
  const allocationsByBomOrItemKey = new Map<
    string,
    ManufacturingProcessAllocation[]
  >();

  parsedSteps.forEach((ps) => {
    let rawAllocs: any[] = [];
    try {
      rawAllocs =
        typeof ps.raw.bom_allocations === "string"
          ? JSON.parse(ps.raw.bom_allocations || "[]")
          : Array.isArray(ps.raw.bom_allocations)
            ? ps.raw.bom_allocations
            : [];
    } catch (_e) {
      rawAllocs = [];
    }

    if (rawAllocs.length === 0) return;

    // For a PRODUCT node (e.g. M-A, M-B), resolve the immediate downstream PROCESS node that consumes it
    let targetScheduleNode = stepScheduleById.get(ps.step_id)!;
    if (ps.node_type === "PRODUCT") {
      const consumingProcess = parsedSteps.find(
        (other) =>
          other.node_type === "PROCESS" &&
          other.predecessor_ids.includes(ps.step_id),
      );
      const producingProcess = parsedSteps.find(
        (other) =>
          other.node_type === "PROCESS" &&
          ps.predecessor_ids.includes(other.step_id),
      );
      const chosenProcess = consumingProcess || producingProcess;
      if (chosenProcess && stepScheduleById.has(chosenProcess.step_id)) {
        targetScheduleNode = stepScheduleById.get(chosenProcess.step_id)!;
      }
    }

    rawAllocs.forEach((a: any) => {
      const bomId = a.bom_id ? String(a.bom_id) : null;
      const bomRow = bomId ? bomById.get(bomId) : null;
      const itemId = a.item_id
        ? String(a.item_id)
        : bomRow?.item_id
          ? String(bomRow.item_id)
          : null;

      const totalBomReq = Number(bomRow?.required_qty || bomRow?.qty || 0);
      const rawFrac =
        a.fraction !== undefined && Number(a.fraction) > 0
          ? Number(a.fraction)
          : a.qty !== undefined && totalBomReq > 0
            ? Number(a.qty) / totalBomReq
            : 1;
      const fraction = Math.max(0.01, Math.min(1, rawFrac));

      const displayProcessStepName =
        ps.node_type === "PRODUCT"
          ? `[${ps.process_name}] → ${targetScheduleNode.process_name}`
          : targetScheduleNode.process_name;

      const allocEntry: ManufacturingProcessAllocation = {
        bop_step_id: targetScheduleNode.step_id,
        step_sequence: targetScheduleNode.step_sequence,
        process_step_name: displayProcessStepName,
        product_node_id: ps.node_type === "PRODUCT" ? ps.step_id : null,
        product_node_name: ps.node_type === "PRODUCT" ? ps.process_name : null,
        consuming_process_name: targetScheduleNode.process_name,
        station_id: targetScheduleNode.station_id,
        station_code: targetScheduleNode.station_code,
        station_name: targetScheduleNode.station_name,
        station_cluster_seq: targetScheduleNode.station_cluster_seq,
        fraction,
        is_critical_path: targetScheduleNode.is_critical_path,
        is_root_step: targetScheduleNode.is_root_step,
        dag_depth: targetScheduleNode.dag_depth,
        float_wot_hours: targetScheduleNode.float_wot_hours,
        downstream_process_count: targetScheduleNode.downstream_process_count,
        total_process_count: targetScheduleNode.total_process_count,
        station_start_date: targetScheduleNode.station_start_date,
        station_start_offset_days: targetScheduleNode.station_start_offset_days,
      };

      if (bomId) {
        const list = allocationsByBomOrItemKey.get(`BOM:${bomId}`) || [];
        list.push(allocEntry);
        allocationsByBomOrItemKey.set(`BOM:${bomId}`, list);
      }
      if (itemId) {
        const list = allocationsByBomOrItemKey.get(`ITEM:${itemId}`) || [];
        list.push(allocEntry);
        allocationsByBomOrItemKey.set(`ITEM:${itemId}`, list);
      }
    });
  });

  // 4. Resolve Supplier Pricing (SSOT only — zero fallback to items.unit_price or 15000) & Lead Time
  const fallbackSupplier = db
    .prepare("SELECT id, name FROM suppliers ORDER BY name ASC LIMIT 1")
    .get() as { id: string; name: string } | undefined;

  const getBestSupplier = (itemId: string, _legacyFallbackPrice?: number) => {
    const ssot = resolveSsotPriceFromDb(itemId);

    const itemRow = db
      .prepare(
        `SELECT i.lead_time_days, i.moq, i.category,
                COALESCE(NULLIF(i.min_stock, 0), inv.min_stock, 0) as min_stock,
                COALESCE(i.lot_sizing_policy, 'MOQ_MULTIPLE') as lot_sizing_policy,
                COALESCE(i.order_multiple, 1) as order_multiple,
                COALESCE(i.fixed_lot_qty, 0) as fixed_lot_qty
         FROM items i
         LEFT JOIN inventory inv ON inv.item_id = i.id
         WHERE i.id = ?`,
      )
      .get(itemId) as any;

    const leadTime = resolveEffectiveLeadTimeDays(
      ssot.lead_time_days,
      itemRow?.lead_time_days,
      4,
    );
    const resolvedMoq = Math.max(
      1,
      Number(ssot.moq) || Number(itemRow?.moq) || 1,
    );
    const resolvedPolicy = normalizeLotSizingPolicy(
      ssot.lot_sizing_policy || itemRow?.lot_sizing_policy,
    );
    const resolvedMultiple = Math.max(
      1,
      Number(ssot.order_multiple) || Number(itemRow?.order_multiple) || 1,
    );
    const resolvedFixedLot = Math.max(0, Number(itemRow?.fixed_lot_qty) || 0);

    return {
      unit_price: ssot.is_rfq ? 0 : ssot.unit_price,
      is_rfq: ssot.is_rfq,
      price_source: ssot.price_source,
      price_as_of: ssot.price_as_of,
      price_remark: ssot.remark,
      lead_time_days: leadTime,
      moq: resolvedMoq,
      lot_sizing_policy: resolvedPolicy,
      order_multiple: resolvedMultiple,
      fixed_lot_qty: resolvedFixedLot,
      min_stock: Math.max(0, Number(itemRow?.min_stock || 0)),
      category: String(itemRow?.category || "RAW_MATERIAL"),
      supplier_id: ssot.supplier_id || fallbackSupplier?.id || null,
      supplier_name:
        ssot.supplier_name ||
        (ssot.is_rfq ? "RFQ Pending Quote" : fallbackSupplier?.name || null),
    };
  };

  // 5. Plant-Wide Open Incoming POs (Scheduled Receipts) & Cross-Project Free Stock Contention
  const openGeneralPoRows = db
    .prepare(
      `SELECT
         pri.item_id,
         po.id as po_id,
         po.po_number,
         COALESCE(po.expected_date, pri.expected_delivery_date) as expected_date,
         COALESCE(pr.project_id, 'GENERAL') as pr_project_id,
         SUM(pri.qty) as ordered_qty,
         COALESCE((
           SELECT SUM(COALESCE(gi.qty_passed, CASE WHEN g.qc_status = 'REJECTED' THEN 0 ELSE gi.qty_received END))
           FROM grn_items gi
           JOIN grns g ON gi.grn_id = g.id
           WHERE g.po_id = po.id AND gi.item_id = pri.item_id AND g.qc_status IN ('PASSED', 'CONDITIONAL')
         ), 0) as received_qty
       FROM pr_items pri
       JOIN purchase_orders po ON pri.po_id = po.id
       LEFT JOIN purchase_requests pr ON pri.pr_id = pr.id
       WHERE po.archived = 0
         AND po.archived_at IS NULL
         AND po.status IN ('DRAFTED', 'PENDING', 'ISSUED', 'PARTIAL')
         AND COALESCE(pr.archived, 0) = 0
         AND COALESCE(pr.status, 'AUTHORIZED') != 'CANCELLED'
       GROUP BY pri.item_id, po.id, po.po_number, COALESCE(po.expected_date, pri.expected_delivery_date), COALESCE(pr.project_id, 'GENERAL')`,
    )
    .all() as Array<{
      item_id: string;
      po_id: string;
      po_number: string;
      expected_date: string | null;
      pr_project_id: string;
      ordered_qty: number;
      received_qty: number;
    }>;

  const openPoPoolByItemId = new Map<
    string,
    { total_qty: number; earliest_eta: string | null; po_numbers: string[] }
  >();
  for (const row of openGeneralPoRows) {
    const netRemaining = Math.max(
      0,
      Number(row.ordered_qty || 0) - Number(row.received_qty || 0),
    );
    if (netRemaining <= 0.001) continue;
    // Exclude POs strictly earmarked for a specific manufacturing project (already credited to that project's locked PR/PO qty)
    const projRef = String(row.pr_project_id || "GENERAL").toUpperCase();
    const isGeneralReplenishment = ["GENERAL", "STOCK", "WAREHOUSE", "CONSUMABLE"].includes(projRef);
    if (!isGeneralReplenishment) continue;

    const entry = openPoPoolByItemId.get(row.item_id) || {
      total_qty: 0,
      earliest_eta: null,
      po_numbers: [],
    };
    entry.total_qty = Number((entry.total_qty + netRemaining).toFixed(4));
    if (row.expected_date) {
      if (!entry.earliest_eta || row.expected_date < entry.earliest_eta) {
        entry.earliest_eta = String(row.expected_date).slice(0, 10);
      }
    }
    if (row.po_number && !entry.po_numbers.includes(row.po_number)) {
      entry.po_numbers.push(row.po_number);
    }
    openPoPoolByItemId.set(row.item_id, entry);
  }

  // Query earlier active manufacturing projects competing for shared warehouse free stock (ordered chronologically by start_date)
  const projectOrderKey = `${masterStartDate}__${String(actualProjectId)}`;
  const earlierActiveProjects = db
    .prepare(
      `SELECT p.id, p.name, COALESCE(p.spk_number, p.id) as spk_ref,
              COALESCE(p.qty, 1) as qty,
              COALESCE(NULLIF(p.start_date, ''), p.created_at, '9999-12-31') as sort_date
       FROM projects p
       WHERE p.id != ?
         AND COALESCE(p.status, 'ACTIVE') NOT IN ('FINISHED', 'COMPLETED', 'CLOSED', 'CANCELLED', 'ARCHIVED', 'INTERNAL_OVERHEAD')
         AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
       ORDER BY sort_date ASC, p.id ASC`,
    )
    .all(actualProjectId) as Array<{
      id: string;
      name: string;
      spk_ref: string;
      qty: number;
      sort_date: string;
    }>;

  const priorProjectsForContention = earlierActiveProjects.filter((ep) => {
    const epKey = `${String(ep.sort_date).slice(0, 10)}__${String(ep.id)}`;
    return epKey < projectOrderKey;
  });

  // Pull Open PR Items & Compute Project BOM MRP Netting
  const pendingPrRows = db
    .prepare(
      `SELECT
         pri.id as pr_item_id,
         pri.pr_id,
         pr.pr_number,
         pri.item_id,
         i.item_code,
         i.name as item_name,
         COALESCE(i.category, 'RAW_MATERIAL') as item_category,
         COALESCE(pri.dimension, i.dimension, '') as dimension,
         COALESCE(pri.spec, i.spec, '') as spec,
         COALESCE(i.uom, 'PCS') as uom,
         pri.qty,
         COALESCE(
           (SELECT isp.unit_price FROM item_supplier_prices isp WHERE isp.item_id = i.id AND isp.unit_price > 0 ORDER BY COALESCE(isp.is_preferred, 0) DESC, isp.unit_price ASC LIMIT 1),
           0
         ) as unit_price,
         pri.expected_delivery_date
       FROM pr_items pri
       JOIN purchase_requests pr ON pri.pr_id = pr.id
       JOIN items i ON pri.item_id = i.id
       WHERE pri.po_id IS NULL
         AND pri.plan_id IS NULL
         AND COALESCE(pr.archived, 0) = 0
         AND pr.status NOT IN ('CANCELLED', 'REVISION')
         AND COALESCE(pr.project_id, 'GENERAL') = ?
       ORDER BY pri.qty DESC`,
    )
    .all(actualProjectId) as any[];

  let grossBomTotalQty = 0;
  let warehouseFreeUsableQty = 0;
  let projectAllocatedTotalQty = 0;
  let existingPrTotalQty = 0;
  let netShortageTotalQty = 0;
  let safetyStockFloorTotalQty = 0;
  let openPoScheduledTotalQty = 0;
  const contendedItemsList: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    free_stock: number;
    safety_stock: number;
    contended_by_earlier_projects_qty: number;
    nettable_for_this_project_qty: number;
    earlier_projects: string[];
  }> = [];
  const openPoItemsList: Array<{
    item_id: string;
    item_code: string;
    item_name: string;
    open_po_qty: number;
    earliest_eta: string | null;
    po_numbers: string[];
  }> = [];

  const mrpByItemId = new Map<
    string,
    {
      gross_bom_qty: number;
      warehouse_free_qty: number;
      safety_stock_qty: number;
      nettable_free_stock_qty: number;
      open_po_credit_qty: number;
      open_po_numbers: string[];
      earliest_open_po_eta: string | null;
      contention_shortfall_qty: number;
      contended_by_projects: string[];
      project_allocated_qty: number;
      existing_pr_qty: number;
      unplanned_pr_qty: number;
      net_shortage_qty: number;
    }
  >();

  const unallocatedBomItems: UnallocatedBomGateItem[] = [];
  const synthesizedBomCandidates: any[] = [];

  for (const b of projectBoms) {
    if (!b.item_id) continue;
    const itemIdStr = String(b.item_id);
    const bomIdStr = String(b.id || itemIdStr);
    const grossBomQty = Math.max(
      0,
      Number(b.required_qty || b.qty || 1) * targetOrderQty,
    );

    const matchedProductAllocs =
      (b.id && allocationsByBomOrItemKey.get(`BOM:${b.id}`)) ||
      allocationsByBomOrItemKey.get(`ITEM:${itemIdStr}`) ||
      [];
    const totalAllocatedFraction = Math.min(
      1,
      Number(
        matchedProductAllocs
          .reduce((sum: number, a: any) => sum + Number(a.fraction || 0), 0)
          .toFixed(4),
      ),
    );

    if (matchedProductAllocs.length === 0 || totalAllocatedFraction < 0.999) {
      const unallocFraction = Math.max(0, 1 - totalAllocatedFraction);
      unallocatedBomItems.push({
        bom_id: bomIdStr,
        item_id: itemIdStr,
        item_code: b.item_code || itemIdStr,
        item_name: b.item_name || "BOM Material",
        uom: b.uom || "PCS",
        gross_bom_qty: grossBomQty,
        allocated_fraction: totalAllocatedFraction,
        unallocated_qty: Number((grossBomQty * unallocFraction).toFixed(2)),
      });
    }

    const invRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(physical_qty), 0) as physical_qty,
           COALESCE(SUM(free_stock), 0) as free_stock,
           COALESCE(SUM(allocated_stock), 0) as allocated_stock,
           COALESCE(SUM(reserved_qty), 0) as reserved_qty,
           COALESCE(MAX(min_stock), 0) as inv_min_stock
         FROM inventory
         WHERE item_id = ?`,
      )
      .get(itemIdStr) as
      | {
          physical_qty: number;
          free_stock: number;
          allocated_stock: number;
          reserved_qty: number;
          inv_min_stock: number;
        }
      | undefined;

    const itemMinRow = db
      .prepare("SELECT COALESCE(min_stock, 0) as item_min_stock FROM items WHERE id = ?")
      .get(itemIdStr) as { item_min_stock: number } | undefined;

    const safetyStockFloor = Math.max(
      0,
      Number(itemMinRow?.item_min_stock || invRow?.inv_min_stock || 0),
    );

    const totalPhysicalStock = Math.max(0, Number(invRow?.physical_qty || 0));
    const computedFreeFallback = Math.max(
      0,
      totalPhysicalStock -
        Math.max(Number(invRow?.allocated_stock || 0), Number(invRow?.reserved_qty || 0)),
    );
    const warehouseFreeStock = Math.max(
      0,
      invRow && invRow.free_stock !== null && invRow.free_stock !== undefined
        ? Number(invRow.free_stock)
        : computedFreeFallback,
    );

    // Protect Safety Stock Floor (`items.min_stock`): free stock available for netting is only the surplus above safety stock
    const plantNettableFreeAboveSafety = Math.max(0, warehouseFreeStock - safetyStockFloor);
    const generalOpenPoInfo = openPoPoolByItemId.get(itemIdStr);
    const plantOpenPoTotal = generalOpenPoInfo?.total_qty || 0;

    // Resolve Cross-Project Contention across earlier active projects sharing this item_id
    let remainingFreePool = plantNettableFreeAboveSafety;
    let remainingOpenPoPool = plantOpenPoTotal;
    let contendedByEarlierQty = 0;
    const earlierContendingProjects: string[] = [];

    if ((remainingFreePool > 0 || remainingOpenPoPool > 0) && priorProjectsForContention.length > 0) {
      for (const ep of priorProjectsForContention) {
        const epBomRow = db
          .prepare(
            "SELECT COALESCE(SUM(required_qty), 0) as req FROM boms WHERE project_id = ? AND item_id = ?",
          )
          .get(ep.id, itemIdStr) as { req: number } | undefined;
        const epGross = Math.max(0, Number(epBomRow?.req || 0) * Math.max(1, Number(ep.qty || 1)));
        if (epGross <= 0) continue;

        const epResRow = db
          .prepare(
            `SELECT COALESCE(SUM(qty), 0) as res_qty FROM inventory_reservations
             WHERE (project_id = ? OR spk_id = ?) AND item_id = ?
               AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('CANCELLED', 'RELEASED', 'VOID')`,
          )
          .get(ep.id, ep.spk_ref, itemIdStr) as { res_qty: number } | undefined;
        const epPrRow = db
          .prepare(
            `SELECT COALESCE(SUM(pri.qty), 0) as pr_qty
             FROM pr_items pri
             JOIN purchase_requests pr ON pri.pr_id = pr.id
             WHERE COALESCE(pr.project_id, 'GENERAL') = ? AND pri.item_id = ?
               AND COALESCE(pr.archived, 0) = 0 AND pr.status NOT IN ('CANCELLED', 'COMPLETED')
               AND (pri.plan_id IS NOT NULL OR pri.po_id IS NOT NULL)`,
          )
          .get(ep.id, itemIdStr) as { pr_qty: number } | undefined;

        const epNetDemand = Math.max(
          0,
          epGross - Number(epResRow?.res_qty || 0) - Number(epPrRow?.pr_qty || 0),
        );
        if (epNetDemand <= 0) continue;

        const claimedFree = Math.min(remainingFreePool, epNetDemand);
        remainingFreePool = Math.max(0, Number((remainingFreePool - claimedFree).toFixed(4)));
        const remAfterFree = Math.max(0, epNetDemand - claimedFree);
        const claimedOpenPo = Math.min(remainingOpenPoPool, remAfterFree);
        remainingOpenPoPool = Math.max(0, Number((remainingOpenPoPool - claimedOpenPo).toFixed(4)));

        if (claimedFree + claimedOpenPo > 0.001) {
          contendedByEarlierQty += claimedFree;
          earlierContendingProjects.push(ep.name || ep.id);
        }
      }
    }

    const thisResRow = db
      .prepare(
        `SELECT COALESCE(SUM(qty), 0) as reserved_qty
         FROM inventory_reservations
         WHERE (project_id = ? OR spk_id = ?)
           AND item_id = ?
           AND UPPER(COALESCE(status, 'ACTIVE')) NOT IN ('CANCELLED', 'RELEASED', 'VOID')`,
      )
      .get(actualProjectId, spkRef, itemIdStr) as { reserved_qty: number } | undefined;

    const thisConsumedRow = db
      .prepare(
        `SELECT COALESCE(SUM(c.qty_consumed), 0) as consumed
         FROM bom_item_consumption c
         JOIN boms bm ON c.bom_id = bm.id
         WHERE (bm.project_id = ? OR bm.project_id = ?)
           AND bm.item_id = ?`,
      )
      .get(actualProjectId, spkRef, itemIdStr) as { consumed: number } | undefined;

    const thisConsumed = Math.max(0, Number(thisConsumedRow?.consumed || 0));
    const thisReserved = Math.max(0, Number(thisResRow?.reserved_qty || 0));
    const thisProjectCoveredByStock = Math.max(thisReserved, thisConsumed);

    const lockedOrOrderedPrRow = db
      .prepare(
        `SELECT COALESCE(SUM(pri.qty), 0) as locked_qty
         FROM pr_items pri
         JOIN purchase_requests pr ON pri.pr_id = pr.id
         WHERE COALESCE(pr.project_id, 'GENERAL') = ?
           AND pri.item_id = ?
           AND COALESCE(pr.archived, 0) = 0
           AND pr.status NOT IN ('CANCELLED', 'COMPLETED')
           AND (pri.plan_id IS NOT NULL OR pri.po_id IS NOT NULL)`,
      )
      .get(actualProjectId, itemIdStr) as { locked_qty: number } | undefined;
    const lockedOrOrderedPrQty = Math.max(
      0,
      Number(lockedOrOrderedPrRow?.locked_qty || 0),
    );

    const unplannedPrForItem = pendingPrRows
      .filter((r) => String(r.item_id) === itemIdStr)
      .reduce((s, r) => s + Number(r.qty || 0), 0);

    const totalActivePrForItem = lockedOrOrderedPrQty + unplannedPrForItem;

    const allocatedGrossBomQty = Number(
      (grossBomQty * totalAllocatedFraction).toFixed(4),
    );

    const remainingAfterProjectAlloc = Math.max(
      0,
      allocatedGrossBomQty - thisProjectCoveredByStock - lockedOrOrderedPrQty,
    );
    const usableFreeStock = Math.min(
      remainingAfterProjectAlloc,
      remainingFreePool,
    );
    const contentionShortfallQty =
      contendedByEarlierQty > 0
        ? Math.min(
            Math.max(0, remainingAfterProjectAlloc - usableFreeStock),
            contendedByEarlierQty,
          )
        : 0;
    const openPoCreditQty = Math.min(
      Math.max(0, remainingAfterProjectAlloc - usableFreeStock),
      remainingOpenPoPool,
    );
    const netShortageBeforeUnplannedPr = Math.max(
      0,
      Number((remainingAfterProjectAlloc - usableFreeStock - openPoCreditQty).toFixed(4)),
    );
    const uncoveredShortageAfterUnplannedPr = Math.max(
      0,
      Number((netShortageBeforeUnplannedPr - unplannedPrForItem).toFixed(4)),
    );

    grossBomTotalQty += grossBomQty;
    warehouseFreeUsableQty += usableFreeStock;
    projectAllocatedTotalQty += thisProjectCoveredByStock;
    existingPrTotalQty += totalActivePrForItem;
    netShortageTotalQty += netShortageBeforeUnplannedPr;
    safetyStockFloorTotalQty += safetyStockFloor;
    openPoScheduledTotalQty += openPoCreditQty;

    if (contendedByEarlierQty > 0.001 && remainingAfterProjectAlloc > 0) {
      contendedItemsList.push({
        item_id: itemIdStr,
        item_code: b.item_code || itemIdStr,
        item_name: b.item_name || "BOM Material",
        free_stock: warehouseFreeStock,
        safety_stock: safetyStockFloor,
        contended_by_earlier_projects_qty: Number(contendedByEarlierQty.toFixed(2)),
        nettable_for_this_project_qty: Number(usableFreeStock.toFixed(2)),
        earlier_projects: earlierContendingProjects,
      });
    }
    if (openPoCreditQty > 0.001 && generalOpenPoInfo) {
      openPoItemsList.push({
        item_id: itemIdStr,
        item_code: b.item_code || itemIdStr,
        item_name: b.item_name || "BOM Material",
        open_po_qty: Number(openPoCreditQty.toFixed(2)),
        earliest_eta: generalOpenPoInfo.earliest_eta,
        po_numbers: generalOpenPoInfo.po_numbers,
      });
    }

    mrpByItemId.set(itemIdStr, {
      gross_bom_qty: grossBomQty,
      warehouse_free_qty: warehouseFreeStock,
      safety_stock_qty: safetyStockFloor,
      nettable_free_stock_qty: usableFreeStock,
      open_po_credit_qty: openPoCreditQty,
      open_po_numbers: generalOpenPoInfo?.po_numbers || [],
      earliest_open_po_eta: generalOpenPoInfo?.earliest_eta || null,
      contention_shortfall_qty: contentionShortfallQty,
      contended_by_projects: earlierContendingProjects,
      project_allocated_qty: thisProjectCoveredByStock,
      existing_pr_qty: totalActivePrForItem,
      unplanned_pr_qty: unplannedPrForItem,
      net_shortage_qty: netShortageBeforeUnplannedPr,
    });

    if (matchedProductAllocs.length === 0) {
      continue;
    }

    const candidateQtyToPlan =
      uncoveredShortageAfterUnplannedPr > 0
        ? uncoveredShortageAfterUnplannedPr
        : 0;

    if (candidateQtyToPlan > 0) {
      const itemMeta = db
        .prepare(
          "SELECT item_code, name, category, dimension, spec, uom FROM items WHERE id = ?",
        )
        .get(itemIdStr) as any;

      synthesizedBomCandidates.push({
        pr_item_id: `BOM-MRP-${b.id || itemIdStr}`,
        pr_id: `BOM-MRP-${actualProjectId}`,
        pr_number: "BOM-MRP (Unrequested)",
        item_id: itemIdStr,
        item_code: b.item_code || itemMeta?.item_code || itemIdStr,
        item_name: b.item_name || itemMeta?.name || "BOM Material",
        item_category: b.item_category || itemMeta?.category || "RAW_MATERIAL",
        dimension: b.dimension || itemMeta?.dimension || "",
        spec: b.spec || itemMeta?.spec || "",
        uom: b.uom || itemMeta?.uom || "PCS",
        qty: candidateQtyToPlan,
        unit_price: 0,
        expected_delivery_date: null,
        source_origin: "BOM_MRP" as const,
      });
    }
  }

  const combinedSourceRows = [
    ...pendingPrRows.map((r) => ({
      ...r,
      source_origin: "PR_QUEUE" as const,
    })),
    ...synthesizedBomCandidates,
  ];

  // Build RawCandidateItem list:
  // Confirmed Rule 1: Split per BOP Product Card (e.g. M-A for Process A, M-B for Process B)
  // Confirmed Rule 3: Exclude any project BOM item that is NOT allocated to a BOP Product Card
  const rawItems: RawCandidateItem[] = [];

  for (const row of combinedSourceRows) {
    const supInfo = getBestSupplier(row.item_id, row.unit_price);
    const bomRow = bomByItemId.get(String(row.item_id)) || null;
    const bomId = bomRow?.id ? String(bomRow.id) : null;
    const itemMrp = mrpByItemId.get(String(row.item_id));

    const matchedAllocs =
      (bomId && allocationsByBomOrItemKey.get(`BOM:${bomId}`)) ||
      allocationsByBomOrItemKey.get(`ITEM:${row.item_id}`) ||
      [];

    // Strict Product Card Gate for Manufacturing Projects:
    // If this project has a BOM/BOP (not GENERAL), require the item to be allocated to a BOP Product Card
    if (actualProjectId !== "GENERAL" && matchedAllocs.length === 0) {
      continue;
    }

    const effectiveAllocs: ManufacturingProcessAllocation[] =
      matchedAllocs.length > 0
        ? matchedAllocs
        : [
            {
              bop_step_id: "BOP-STEP-1",
              step_sequence: 1,
              process_step_name:
                stationClusters[0]?.process_names?.[0] ||
                "Cutting & Preparation",
              product_node_id: null,
              product_node_name: null,
              consuming_process_name:
                stationClusters[0]?.process_names?.[0] ||
                "Cutting & Preparation",
              station_id: stationClusters[0]?.station_id || "STN-01",
              station_code: stationClusters[0]?.station_code || "STN-01",
              station_name: stationClusters[0]?.station_name || "Station 1",
              station_cluster_seq: 1,
              fraction: 1,
              is_critical_path: true,
              is_root_step: true,
              dag_depth: 0,
              float_wot_hours: 0,
              downstream_process_count: 1,
              total_process_count: 1,
              station_start_date: masterStartDate,
              station_start_offset_days: 0,
            },
          ];

    const totalFrac = effectiveAllocs.reduce((s, a) => s + a.fraction, 0);
    const normalizedAllocs = effectiveAllocs
      .map((a) => ({
        ...a,
        fraction:
          totalFrac > 0
            ? Number((a.fraction / totalFrac).toFixed(4))
            : Number((1 / effectiveAllocs.length).toFixed(4)),
      }))
      .sort((a, b) => a.step_sequence - b.step_sequence);

    const totalRowQty = Math.max(0.01, Number(row.qty) || 1);
    const isIntRowQty = Math.abs(totalRowQty - Math.round(totalRowQty)) < 1e-4;
    let remainingSplitQty = totalRowQty;

    normalizedAllocs.forEach((alloc, allocIdx) => {
      const isLastAlloc = allocIdx === normalizedAllocs.length - 1;
      const rawSplitQty = isLastAlloc
        ? remainingSplitQty
        : isIntRowQty && totalRowQty >= normalizedAllocs.length
          ? Math.max(1, Math.round(totalRowQty * alloc.fraction))
          : Number((totalRowQty * alloc.fraction).toFixed(4));
      const splitQty = Math.min(remainingSplitQty, Math.max(0.01, rawSplitQty));
      remainingSplitQty = Number((remainingSplitQty - splitQty).toFixed(4));

      const nameCatUpper = `${row.item_name} ${row.item_category} ${row.spec}`.toUpperCase();
      const isConsumableOrSupporting =
        /CONSUMABLE|FASTENER|BOLT|NUT|WASHER|SCREW|PACKAGING|CARTON|LABEL|PAINT|THINNER|ABRASIVE|WELDING ROD|ELECTRODE|FINISHING/.test(
          nameCatUpper,
        );

      const blockingRatio = Math.min(
        1,
        alloc.downstream_process_count /
          Math.max(1, alloc.total_process_count),
      );
      const blockingScore = Math.round(blockingRatio * 40);

      const cpmBase = alloc.is_critical_path
        ? 25
        : alloc.float_wot_hours <= 2
          ? 15
          : 6;
      const leadTimeTightness =
        supInfo.lead_time_days >= alloc.station_start_offset_days
          ? 10
          : supInfo.lead_time_days >=
              Math.max(1, alloc.station_start_offset_days - 2)
            ? 6
            : 2;
      const cpmScore = Math.min(35, cpmBase + leadTimeTightness);

      let depthRoleScore = 15;
      if (isConsumableOrSupporting) {
        depthRoleScore = 4;
      } else if (
        alloc.is_root_step ||
        alloc.station_cluster_seq === 1 ||
        blockingRatio >= 0.75
      ) {
        depthRoleScore = 25;
      } else if (
        alloc.downstream_process_count <= 1 &&
        alloc.total_process_count >= 3
      ) {
        depthRoleScore = 6;
      }

      const priorityScore = Math.min(
        100,
        Math.max(12, blockingScore + cpmScore + depthRoleScore),
      );

      let computedPriority: ManufacturingPriorityTier = "CORE_PROCESS";
      if (
        !isConsumableOrSupporting &&
        (priorityScore >= 68 || (alloc.is_root_step && alloc.is_critical_path))
      ) {
        computedPriority = "CRITICAL_MAIN";
      } else if (
        isConsumableOrSupporting ||
        priorityScore < 38 ||
        (alloc.downstream_process_count <= 1 &&
          alloc.total_process_count >= 3 &&
          !alloc.is_critical_path)
      ) {
        computedPriority = "SUPPORTING";
      } else {
        computedPriority = "CORE_PROCESS";
      }

      const cpmReasonTag = alloc.is_critical_path
        ? "CPM"
        : `Float ${alloc.float_wot_hours}h`;
      const blockReasonTag = `Blocks ${alloc.downstream_process_count}/${alloc.total_process_count} steps`;
      const prodCardTag = alloc.product_node_name
        ? `Card ${alloc.product_node_name} (${Math.round(alloc.fraction * 100)}%) · `
        : "";
      const priorityReason = `${prodCardTag}${cpmReasonTag} · ${blockReasonTag}`;

      const fullGrossBom =
        itemMrp?.gross_bom_qty ||
        Math.max(
          totalRowQty,
          Number(bomRow?.required_qty || 0) * targetOrderQty || totalRowQty,
        );
      const splitGrossBom = Number((fullGrossBom * alloc.fraction).toFixed(4));

      const singleAllocForThisCard: ManufacturingProcessAllocation = {
        ...alloc,
        fraction: 1,
      };

      rawItems.push({
        item_id: row.item_id,
        item_code: row.item_code || row.item_id,
        item_name: row.item_name || "Material Item",
        category: row.item_category || supInfo.category,
        dimension: row.dimension || "",
        spec: row.spec || "",
        uom: row.uom || "PCS",
        qty: splitQty,
        bom_required_qty: splitGrossBom,
        gross_bom_qty: splitGrossBom,
        warehouse_free_qty: Number(
          ((itemMrp?.warehouse_free_qty ?? 0) * alloc.fraction).toFixed(2),
        ),
        project_allocated_qty: Number(
          ((itemMrp?.project_allocated_qty ?? 0) * alloc.fraction).toFixed(2),
        ),
        existing_pr_qty: Number(
          (
            (itemMrp?.existing_pr_qty ??
              (row.source_origin === "PR_QUEUE" ? totalRowQty : 0)) *
            alloc.fraction
          ).toFixed(2),
        ),
        net_shortage_qty: splitQty,
        source_origin: row.source_origin || "PR_QUEUE",
        unit_price: supInfo.unit_price,
        is_rfq: supInfo.is_rfq,
        price_source: supInfo.price_source,
        price_as_of: supInfo.price_as_of,
        price_remark: supInfo.price_remark,
        lead_time_days: supInfo.lead_time_days,
        moq: supInfo.moq,
        lot_sizing_policy: supInfo.lot_sizing_policy,
        order_multiple: supInfo.order_multiple,
        fixed_lot_qty: supInfo.fixed_lot_qty,
        safety_stock_qty: Number(
          ((itemMrp?.safety_stock_qty ?? supInfo.min_stock) * alloc.fraction).toFixed(2),
        ),
        nettable_free_stock_qty: Number(
          ((itemMrp?.nettable_free_stock_qty ?? 0) * alloc.fraction).toFixed(2),
        ),
        open_po_credit_qty: Number(
          ((itemMrp?.open_po_credit_qty ?? 0) * alloc.fraction).toFixed(2),
        ),
        open_po_numbers: itemMrp?.open_po_numbers || [],
        earliest_open_po_eta: itemMrp?.earliest_open_po_eta || null,
        contention_shortfall_qty: Number(
          ((itemMrp?.contention_shortfall_qty ?? 0) * alloc.fraction).toFixed(2),
        ),
        contended_by_projects: itemMrp?.contended_by_projects || [],
        bom_id: bomId,
        product_node_id: alloc.product_node_id || null,
        product_node_name: alloc.product_node_name || null,
        consuming_process_name:
          alloc.consuming_process_name || alloc.process_step_name,
        bop_step_id: alloc.bop_step_id,
        process_step_name: alloc.process_step_name,
        step_sequence: alloc.step_sequence,
        station_id: alloc.station_id,
        station_code: alloc.station_code,
        station_name: alloc.station_name,
        station_cluster_seq: alloc.station_cluster_seq,
        station_start_date: alloc.station_start_date,
        station_start_offset_days: alloc.station_start_offset_days,
        is_critical_path: alloc.is_critical_path,
        is_root_step: alloc.is_root_step,
        float_hours: alloc.float_wot_hours,
        downstream_process_count: alloc.downstream_process_count,
        total_process_count: alloc.total_process_count,
        priority_tier: computedPriority,
        priority_score: priorityScore,
        priority_reason: priorityReason,
        is_priority_manual_override: false,
        process_allocation_fraction: alloc.fraction,
        process_allocations: [singleAllocForThisCard],
        preferred_supplier_id: supInfo.supplier_id,
        preferred_supplier_name: supInfo.supplier_name,
        source_pr_id: row.pr_id,
        source_pr_number: row.pr_number,
        source_pr_item_id:
          normalizedAllocs.length > 1
            ? `${row.pr_item_id}__${alloc.product_node_id || alloc.bop_step_id}`
            : row.pr_item_id,
        expected_delivery_date: row.expected_delivery_date || null,
      });
    });
  }

  const sourceMode: "BOM_MRP" | "PR_QUEUE" | "HYBRID" =
    pendingPrRows.length > 0 && synthesizedBomCandidates.length > 0
      ? "HYBRID"
      : synthesizedBomCandidates.length > 0
        ? "BOM_MRP"
        : "PR_QUEUE";

  return {
    project,
    masterSchedule: {
      master_start_date: masterStartDate,
      master_end_date: masterEndDate,
      target_order_qty: targetOrderQty,
      master_lot_size: masterLotSize,
      total_wot_lots: totalWotLots,
      shift_hours: shiftHours,
      factory_factor: factoryFactor,
      single_wot_critical_hours: singleWotCriticalHours,
      bottleneck_wot_hours: bottleneckWotHours,
      wot_cadence_days: wotCadenceDays,
      production_horizon_days: productionHorizonDays,
      takt_summary: taktSummary,
    },
    taktSummary,
    mrpSummary: {
      total_bom_items: projectBoms.length,
      gross_bom_total_qty: Number(grossBomTotalQty.toFixed(2)),
      warehouse_free_usable_qty: Number(warehouseFreeUsableQty.toFixed(2)),
      project_allocated_qty: Number(projectAllocatedTotalQty.toFixed(2)),
      existing_pr_qty: Number(existingPrTotalQty.toFixed(2)),
      net_shortage_qty: Number(
        (netShortageTotalQty || rawItems.reduce((s, i) => s + i.qty, 0)).toFixed(2),
      ),
      safety_stock_floor_qty: Number(safetyStockFloorTotalQty.toFixed(2)),
      open_po_scheduled_qty: Number(openPoScheduledTotalQty.toFixed(2)),
      contended_stock_items_count: contendedItemsList.length,
      contended_items: contendedItemsList,
      open_po_items: openPoItemsList,
      bom_to_bop_allocation_pct:
        grossBomTotalQty > 0
          ? Math.max(
              0,
              Math.min(
                100,
                Math.round(
                  ((grossBomTotalQty -
                    unallocatedBomItems.reduce((s, u) => s + Number(u.unallocated_qty || 0), 0)) /
                    grossBomTotalQty) *
                    100,
                ),
              ),
            )
          : projectBoms.length === 0
            ? 0
            : 100,
      source_mode: sourceMode,
      unallocated_bom_items: unallocatedBomItems,
    },
    bopSteps,
    stepSchedules,
    stationClusters,
    items: rawItems,
    productionLinkage,
  };
}

/**
 * Manufacturing-Driven Procurement Wave Simulation Engine (Reset from 0):
 * - No Warehouse or Finance Sweetspot caps.
 * - Waves are built from:
 *   1. Setup Master station start dates & WOT lot cadence (Target Arrival Date = Station/Lot Need Date - Safety Buffer)
 *   2. BOP Product Card -> Consuming Process allocations (e.g. [M-A] -> Process A, [M-B] -> Process B)
 *   3. Automated Smart BOP Graph Priority (CRITICAL_MAIN, CORE_PROCESS, SUPPORTING)
 */
export function buildManufacturingWaveSimulation(params: {
  project_id: string;
  strategy_mode?: ManufacturingStrategyMode | string;
  wot_lots_per_wave?: number;
  lead_time_buffer_days?: number;
}) {
  const strategyMode = normalizeStrategyMode(params.strategy_mode);
  const bufferDays = Math.max(1, Number(params.lead_time_buffer_days) || 3);

  const {
    project,
    masterSchedule,
    taktSummary,
    mrpSummary,
    bopSteps,
    stepSchedules,
    stationClusters,
    items,
    productionLinkage,
  } = resolveProjectManufacturingContext(params.project_id);

  const qcBufferDays = resolveQcBufferDays(bufferDays);
  const todayIsoSim = getTodayJakartaIso();
  const formatWaveShortDate = (iso?: string | null) => {
    if (!iso) return "—";
    const clean = String(iso).slice(0, 10);
    const parts = clean.split("-");
    if (parts.length !== 3) return clean;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
    return `${parts[2]} ${months[mIdx]}`;
  };

  // Canonical WOTs with explicit tail tracking (e.g. Q=25, L=10 -> [10, 10, 5 (isTail)])
  const canonicalWots = buildWotsFromOrder(
    masterSchedule.target_order_qty,
    masterSchedule.master_lot_size,
    { projectCode: project.resolved_spk_number || project.spk_number || project.id },
  );
  const totalWotLots = Math.max(1, canonicalWots.length);

  // Pull Scheduler V2 version & input hash for tight finite-capacity date correlation
  const latestScheduleV2 = getLatestScheduleVersionV2(project.id || params.project_id);
  const currentInputHash = computeProjectPlanningInputHash(project.id || params.project_id);
  const schedOpByBopAndWotSeq = new Map<string, any>();
  if (latestScheduleV2?.operations) {
    for (const op of latestScheduleV2.operations) {
      schedOpByBopAndWotSeq.set(`${op.bop_id}::${op.wot_sequence}`, op);
    }
  }

  const maxLeadTimeForProject = items.length > 0
    ? Math.max(...items.map((it) => Number(it.lead_time_days || 4)))
    : 4;
  const approxOrderValue = Math.round(
    items.reduce((sum, it) => sum + Number(it.qty || 0) * Number(it.unit_price || 0), 0),
  );
  const hasMoqItems = items.some(
    (it) => Number(it.moq || 1) > 1 || Number(it.order_multiple || 1) > 1,
  );

  const optimalWavePlan = suggestOptimalWaveCount({
    projectQty: masterSchedule.target_order_qty,
    masterLotSize: masterSchedule.master_lot_size,
    totalLeadTimeDays: maxLeadTimeForProject,
    stationCount: stationClusters.length,
    bomItemsCount: items.length,
    hasMoqConstraints: hasMoqItems,
    totalEstimatedOrderValue: approxOrderValue,
    productionHorizonDays: masterSchedule.production_horizon_days,
    workingDaysUntilNeed: workingDaysBetweenIso(
      todayIsoSim,
      masterSchedule.master_start_date,
    ),
  });

  const optimalWaves = optimalWavePlan.optimalWaveCount;
  const calculatedLotsPerWave = Math.max(
    1,
    Math.ceil(totalWotLots / optimalWaves),
  );
  const wotLotsPerWave = Math.max(
    1,
    Math.min(
      totalWotLots,
      Number(params.wot_lots_per_wave) || calculatedLotsPerWave,
    ),
  );

  const requestedGroupCount =
    strategyMode === "BOP_PROCESS_SEQUENCE"
      ? 1
      : params.wot_lots_per_wave
        ? Math.max(1, Math.ceil(totalWotLots / wotLotsPerWave))
        : optimalWaves;

  // Deterministic K-group partition (e.g. N=5, K=4 -> [2, 1, 1, 1] preserving exact tail weights)
  const wotReleaseGroups = partitionWotsIntoContiguousGroups(
    canonicalWots,
    requestedGroupCount,
  );
  const wotBatchGroupsCount = Math.max(1, wotReleaseGroups.length);

  const totalLotQty = Number(
    items.reduce((sum, it) => sum + Number(it.qty || 0), 0).toFixed(4),
  );
  const totalEstimatedBudget = approxOrderValue;

  interface ManufacturingWaveBucket {
    stageKey: string;
    station_id: string;
    station_code: string;
    station_name: string;
    station_cluster_seq: number;
    bop_process_summary: string;
    wot_batch_index: number;
    wot_lot_start: number;
    wot_lot_end: number;
    wot_lot_numbers: number[];
    wot_lot_range: string;
    wot_batch_ratio: number;
    earliest_order_date: string;
    production_need_date: string;
    supplier_id: string | null;
    supplier_name: string;
    priority_focus: ManufacturingPriorityTier;
    items: any[];
  }

  const waveBucketsMap = new Map<string, ManufacturingWaveBucket>();

  // Helper to allocate a specific item quantity into a target material-buying wave bucket
  const allocateItemToWaveBucket = (
    bucketMeta: Omit<ManufacturingWaveBucket, "items" | "wot_lot_numbers">,
    lotNumsCovered: number[],
    item: RawCandidateItem,
    allocInfo: ManufacturingProcessAllocation,
    allocQty: number,
    lotSplitLabel: string,
    itemNeedDate: string,
    itemTargetOrderDate: string,
  ) => {
    const cleanQty = Number(Math.max(0.01, allocQty).toFixed(4));
    let bucket = waveBucketsMap.get(bucketMeta.stageKey);
    if (!bucket) {
      bucket = {
        ...bucketMeta,
        wot_lot_numbers: [...lotNumsCovered],
        earliest_order_date: itemTargetOrderDate,
        items: [],
      };
      waveBucketsMap.set(bucketMeta.stageKey, bucket);
    } else {
      for (const ln of lotNumsCovered) {
        if (!bucket.wot_lot_numbers.includes(ln)) {
          bucket.wot_lot_numbers.push(ln);
        }
      }
      bucket.wot_lot_numbers.sort((a, b) => a - b);
      bucket.wot_lot_start = Math.min(...bucket.wot_lot_numbers);
      bucket.wot_lot_end = Math.max(...bucket.wot_lot_numbers);
      if (itemNeedDate < bucket.production_need_date) {
        bucket.production_need_date = itemNeedDate;
      }
      if (itemTargetOrderDate < bucket.earliest_order_date) {
        bucket.earliest_order_date = itemTargetOrderDate;
      }
      if (
        priorityRank(bucketMeta.priority_focus) <
        priorityRank(bucket.priority_focus)
      ) {
        bucket.priority_focus = bucketMeta.priority_focus;
      }
    }

    const existing = bucket.items.find(
      (x) =>
        x.source_pr_item_id === item.source_pr_item_id &&
        x.bop_step_id === allocInfo.bop_step_id &&
        x.product_node_id === (allocInfo.product_node_id || null),
    );

    if (existing) {
      const uomClass = resolveUomClass(item.uom, item.uom_class);
      const nextNetQty = Number(
        (Number(existing.net_required_qty ?? existing.allocated_wave_qty) + cleanQty).toFixed(4),
      );
      const lotRes = applyLotSizingRule({
        netQtyRaw: nextNetQty,
        policy: item.lot_sizing_policy,
        moqRaw: item.moq,
        orderMultipleRaw: item.order_multiple,
        fixedLotQtyRaw: item.fixed_lot_qty,
      });
      existing.uom_class = uomClass;
      existing.net_required_qty = roundQtyByUom(nextNetQty, uomClass);
      existing.moq = Math.max(1, Number(item.moq || 1));
      existing.lot_sizing_policy = lotRes.effectivePolicy;
      existing.order_multiple = Math.max(1, Number(item.order_multiple || 1));
      existing.fixed_lot_qty = Math.max(0, Number(item.fixed_lot_qty || 0));
      existing.moq_surplus_qty = lotRes.surplusQty;
      existing.allocated_wave_qty = roundQtyByUom(lotRes.orderedQty, uomClass);
      existing.subtotal_cost = item.is_rfq
        ? 0
        : Math.round(existing.allocated_wave_qty * item.unit_price);
      if (itemNeedDate < existing.station_need_date) {
        existing.station_need_date = itemNeedDate;
      }
    } else {
      const uomClass = resolveUomClass(item.uom, item.uom_class);
      const lotRes = applyLotSizingRule({
        netQtyRaw: cleanQty,
        policy: item.lot_sizing_policy,
        moqRaw: item.moq,
        orderMultipleRaw: item.order_multiple,
        fixedLotQtyRaw: item.fixed_lot_qty,
      });
      const roundedOrderedQty = roundQtyByUom(lotRes.orderedQty, uomClass);
      bucket.items.push({
        id: `PPI-SIM-${bucket.items.length + 1}-${Math.random().toString(36).substring(2, 6)}`,
        wave_number: 1,
        item_id: item.item_id,
        item_code: item.item_code,
        item_name: item.item_name,
        category: item.category,
        dimension: item.dimension,
        spec: item.spec,
        uom: item.uom,
        uom_class: uomClass,
        total_project_qty: item.qty,
        bom_required_qty: item.bom_required_qty,
        gross_bom_qty: item.gross_bom_qty ?? item.bom_required_qty,
        warehouse_free_qty: item.warehouse_free_qty ?? 0,
        safety_stock_qty: item.safety_stock_qty ?? 0,
        nettable_free_stock_qty: item.nettable_free_stock_qty ?? item.warehouse_free_qty ?? 0,
        open_po_credit_qty: item.open_po_credit_qty ?? 0,
        open_po_numbers: item.open_po_numbers || [],
        earliest_open_po_eta: item.earliest_open_po_eta || null,
        contention_shortfall_qty: item.contention_shortfall_qty ?? 0,
        contended_by_projects: item.contended_by_projects || [],
        project_allocated_qty: item.project_allocated_qty ?? 0,
        existing_pr_qty: item.existing_pr_qty ?? 0,
        net_shortage_qty: item.net_shortage_qty ?? item.qty,
        net_required_qty: roundQtyByUom(cleanQty, uomClass),
        moq: Math.max(1, Number(item.moq || 1)),
        lot_sizing_policy: lotRes.effectivePolicy,
        order_multiple: Math.max(1, Number(item.order_multiple || 1)),
        fixed_lot_qty: Math.max(0, Number(item.fixed_lot_qty || 0)),
        moq_surplus_qty: lotRes.surplusQty,
        source_origin: item.source_origin ?? "PR_QUEUE",
        allocated_wave_qty: roundedOrderedQty,
        unit_price: item.unit_price,
        is_rfq: Boolean(item.is_rfq),
        price_source: item.price_source || (item.unit_price > 0 ? "SUPPLIER_PRICE_MATRIX" : "RFQ_UNPRICED"),
        price_as_of: item.price_as_of || null,
        price_remark: item.price_remark || null,
        subtotal_cost: item.is_rfq ? 0 : Math.round(roundedOrderedQty * item.unit_price),
        lead_time_days: item.lead_time_days,
        bom_id: item.bom_id,
        product_node_id: allocInfo.product_node_id || item.product_node_id || null,
        product_node_name: allocInfo.product_node_name || item.product_node_name || null,
        consuming_process_name:
          allocInfo.consuming_process_name ||
          item.consuming_process_name ||
          allocInfo.process_step_name,
        bop_step_id: allocInfo.bop_step_id,
        process_step_name: allocInfo.process_step_name,
        step_sequence: allocInfo.step_sequence,
        station_id: allocInfo.station_id,
        station_code: allocInfo.station_code,
        station_name: allocInfo.station_name,
        priority_tier: item.priority_tier,
        priority_score: item.priority_score,
        priority_reason: item.priority_reason,
        downstream_process_count: allocInfo.downstream_process_count,
        total_process_count: allocInfo.total_process_count,
        float_hours: allocInfo.float_wot_hours,
        is_priority_manual_override: false,
        is_critical_path: allocInfo.is_critical_path,
        process_allocation_fraction: item.process_allocation_fraction,
        station_need_date: itemNeedDate,
        preferred_supplier_id: item.preferred_supplier_id,
        preferred_supplier_name: item.preferred_supplier_name,
        source_pr_id: item.source_pr_id,
        source_pr_number: item.source_pr_number,
        source_pr_item_id: String(item.source_pr_item_id || "").split("__")[0],
        expected_delivery_date: item.expected_delivery_date,
        lot_split_label: lotSplitLabel,
      });
    }
  };

  // Sort items by Order Readiness (Priority -> Station Cluster -> Step Sequence -> Total Value)
  const sortedItems = [...items].sort((a, b) => {
    if (a.station_cluster_seq !== b.station_cluster_seq) {
      return a.station_cluster_seq - b.station_cluster_seq;
    }
    if (a.step_sequence !== b.step_sequence) {
      return a.step_sequence - b.step_sequence;
    }
    if (priorityRank(a.priority_tier) !== priorityRank(b.priority_tier)) {
      return priorityRank(a.priority_tier) - priorityRank(b.priority_tier);
    }
    return b.qty * b.unit_price - a.qty * a.unit_price;
  });

  for (const item of sortedItems) {
    const totalItemQty = Number(item.qty);
    const isIntegerQty = Math.abs(totalItemQty - Math.round(totalItemQty)) < 1e-4;
    const processAllocs =
      item.process_allocations && item.process_allocations.length > 0
        ? item.process_allocations
        : [
            {
              bop_step_id: item.bop_step_id || "BOP-1",
              step_sequence: item.step_sequence || 1,
              process_step_name: item.process_step_name || "Manufacturing",
              product_node_id: item.product_node_id || null,
              product_node_name: item.product_node_name || null,
              consuming_process_name:
                item.consuming_process_name ||
                item.process_step_name ||
                "Manufacturing",
              station_id: item.station_id || "STN-01",
              station_code: item.station_code || "STN-01",
              station_name: item.station_name || "Station 1",
              station_cluster_seq: item.station_cluster_seq || 1,
              fraction: 1,
              is_critical_path: item.is_critical_path,
              is_root_step: item.is_root_step,
              dag_depth: 0,
              float_wot_hours: item.float_hours || 0,
              downstream_process_count: item.downstream_process_count || 1,
              total_process_count: item.total_process_count || 1,
              station_start_date: item.station_start_date,
              station_start_offset_days: item.station_start_offset_days,
            },
          ];

    let remainingForItem = totalItemQty;

    processAllocs.forEach((pAlloc, pIdx) => {
      const isLastProcessAlloc = pIdx === processAllocs.length - 1;
      const rawProcessQty = isLastProcessAlloc
        ? remainingForItem
        : isIntegerQty && totalItemQty >= processAllocs.length
          ? Math.max(1, Math.round(totalItemQty * pAlloc.fraction))
          : Number((totalItemQty * pAlloc.fraction).toFixed(4));

      const processStageQty = Math.min(
        remainingForItem,
        Math.max(0.01, rawProcessQty),
      );
      remainingForItem = Number((remainingForItem - processStageQty).toFixed(4));

      const effectiveGroups =
        strategyMode === "BOP_PROCESS_SEQUENCE" ||
        (isIntegerQty && processStageQty < wotBatchGroupsCount)
          ? partitionWotsIntoContiguousGroups(canonicalWots, 1)
          : wotReleaseGroups;

      const groupWeights = effectiveGroups.map((g) => g.totalTargetMinor);
      const stageMinor = toMinorUnits(processStageQty, item.uom);
      const groupMinors = allocateByWeightsMinor(stageMinor, groupWeights);

      for (let bIdx = 0; bIdx < effectiveGroups.length; bIdx++) {
        const grp = effectiveGroups[bIdx];
        const batchQty = fromMinorUnits(groupMinors[bIdx] || 0, item.uom);
        if (batchQty <= 0.0001) continue;

        const wotLotStart = grp.wots[0]?.sequence || 1;
        const wotLotEnd = grp.wots[grp.wots.length - 1]?.sequence || wotLotStart;
        const lotNumsCovered = grp.wots.map((w) => w.sequence);
        const batchRatio =
          masterSchedule.target_order_qty > 0
            ? Number((grp.totalTargetQty / masterSchedule.target_order_qty).toFixed(4))
            : Number((grp.wots.length / totalWotLots).toFixed(4));

        // Prefer exact finite-capacity Scheduler V2 operation need date if available
        const schedMatch = schedOpByBopAndWotSeq.get(`${pAlloc.bop_step_id}::${wotLotStart}`);
        const wotBatchOffsetDays = Math.round(
          (wotLotStart - 1) * masterSchedule.wot_cadence_days,
        );
        const prioritySubStage =
          item.priority_tier === "SUPPORTING" ? "SUPPORTING" : "PRIMARY";
        const supportingDelayDays =
          item.priority_tier === "SUPPORTING" &&
          masterSchedule.production_horizon_days >= 5
            ? 1
            : 0;

        const baseNeedDate = schedMatch?.planned_start_date
          ? String(schedMatch.planned_start_date).slice(0, 10)
          : addDaysIso(pAlloc.station_start_date, wotBatchOffsetDays);

        const batchNeedDate = supportingDelayDays > 0
          ? addDaysIso(baseNeedDate, supportingDelayDays)
          : baseNeedDate;

        // Pre-compute backward order-release date so we group by buyer Order Window + Supplier + Batch
        const itemSchedPreview = resolveClampedItemDeliveryDate({
          productionNeedDate: batchNeedDate,
          bufferWorkingDays: bufferDays,
          qcBufferDays,
          leadTimeDays: Number(item.lead_time_days || 4),
          todayIso: todayIsoSim,
        });
        const releaseCohortIso = getOrderReleaseCohortIso(
          itemSchedPreview.target_order_date,
        );
        const floorNeedCohortIso = getOrderReleaseCohortIso(batchNeedDate);
        const supplierKey = String(
          item.preferred_supplier_id ||
            item.preferred_supplier_name ||
            "UNASSIGNED",
        ).trim();
        const supplierDisplay =
          item.preferred_supplier_name || "Preferred Supplier";

        const stageKey =
          strategyMode === "WOT_BATCH_CADENCE"
            ? `SUP-REL-${releaseCohortIso}-SUP-${supplierKey}-${prioritySubStage}`
            : strategyMode === "BOP_PROCESS_SEQUENCE"
              ? `JIT-NEED-${floorNeedCohortIso}-SUP-${supplierKey}-${prioritySubStage}`
              : `MAT-WIN-${releaseCohortIso}-SUP-${supplierKey}-WOT-${bIdx + 1}-${prioritySubStage}`;

        const wotUnitsCovered = grp.totalTargetQty;
        const wotLotRangeLabel =
          totalWotLots === 1
            ? `WOT Lot 1/1 (${masterSchedule.target_order_qty} pcs)`
            : wotLotStart === wotLotEnd
              ? `WOT Lot #${wotLotStart}/${totalWotLots} (${wotUnitsCovered} pcs${grp.hasTail ? " · Tail" : ""})`
              : `WOT Lot #${wotLotStart}–#${wotLotEnd} of ${totalWotLots} (${wotUnitsCovered} pcs${grp.hasTail ? " · incl. Tail" : ""})`;

        const cardPct = Math.round((item.process_allocation_fraction || 1) * 100);
        const lotSplitLabel = pAlloc.product_node_name
          ? `Card ${pAlloc.product_node_name} (${cardPct}%) → ${pAlloc.consuming_process_name || pAlloc.process_step_name} · ${wotLotRangeLabel}`
          : `${pAlloc.process_step_name} · ${wotLotRangeLabel}`;

        allocateItemToWaveBucket(
          {
            stageKey,
            station_id: pAlloc.station_id,
            station_code: pAlloc.station_code,
            station_name: pAlloc.station_name,
            station_cluster_seq: pAlloc.station_cluster_seq,
            bop_process_summary: pAlloc.consuming_process_name || pAlloc.process_step_name,
            wot_batch_index: bIdx + 1,
            wot_lot_start: wotLotStart,
            wot_lot_end: wotLotEnd,
            wot_lot_range: wotLotRangeLabel,
            wot_batch_ratio: batchRatio,
            earliest_order_date: itemSchedPreview.target_order_date,
            production_need_date: batchNeedDate,
            supplier_id: item.preferred_supplier_id || null,
            supplier_name: supplierDisplay,
            priority_focus: item.priority_tier,
          },
          lotNumsCovered,
          item,
          pAlloc,
          batchQty,
          lotSplitLabel,
          batchNeedDate,
          itemSchedPreview.target_order_date,
        );
      }
    });
  }

  // Sort buckets chronologically by Earliest Order Release -> Production Need Date -> Priority Focus -> Supplier
  const sortedBuckets = Array.from(waveBucketsMap.values())
    .filter((b) => b.items.length > 0)
    .sort((a, b) => {
      if (a.earliest_order_date !== b.earliest_order_date) {
        return a.earliest_order_date.localeCompare(b.earliest_order_date);
      }
      if (a.production_need_date !== b.production_need_date) {
        return a.production_need_date.localeCompare(b.production_need_date);
      }
      if (priorityRank(a.priority_focus) !== priorityRank(b.priority_focus)) {
        return priorityRank(a.priority_focus) - priorityRank(b.priority_focus);
      }
      return a.supplier_name.localeCompare(b.supplier_name);
    });

  // Cross-bucket MOQ / order-multiple surplus carry-forward across chronological waves!
  // Prevents buying MOQ multiple times when earlier wave's MOQ surplus covers later waves.
  const moqCarryForwardPool = new Map<string, { minor: number; firstBucketItem: any | null }>();
  for (const bucket of sortedBuckets) {
    const survivingItems: any[] = [];
    for (const bItem of bucket.items) {
      const carryKey = `${bItem.item_id}::${bItem.preferred_supplier_id || "DEFAULT"}`;
      const uomClass = resolveUomClass(bItem.uom, bItem.uom_class);
      const rawNetNeed = Math.max(0, Number(bItem.net_required_qty ?? bItem.allocated_wave_qty ?? 0));
      const rawNetMinor = toMinorUnits(rawNetNeed, bItem.uom);

      const pool = moqCarryForwardPool.get(carryKey) || { minor: 0, firstBucketItem: null };
      const absorbedMinor = Math.min(rawNetMinor, pool.minor);
      pool.minor = Math.max(0, pool.minor - absorbedMinor);
      const remainingNetMinor = Math.max(0, rawNetMinor - absorbedMinor);
      const remainingNetQty = fromMinorUnits(remainingNetMinor, bItem.uom);

      if (remainingNetMinor <= 0) {
        // Fully covered by MOQ/lot-sizing surplus carried forward from an earlier wave!
        if (pool.firstBucketItem) {
          pool.firstBucketItem.moq_surplus_qty = Number(
            Math.max(0, fromMinorUnits(pool.minor, bItem.uom)).toFixed(4),
          );
          pool.firstBucketItem.carry_forward_covered_notes = [
            ...(pool.firstBucketItem.carry_forward_covered_notes || []),
            `Covers ${rawNetNeed} ${bItem.uom} for ${bucket.wot_lot_range}`,
          ];
        }
        moqCarryForwardPool.set(carryKey, pool);
        continue;
      }

      const lotRes = applyLotSizingRule({
        netQtyRaw: remainingNetQty,
        policy: bItem.lot_sizing_policy,
        moqRaw: bItem.moq,
        orderMultipleRaw: bItem.order_multiple,
        fixedLotQtyRaw: bItem.fixed_lot_qty,
      });
      const roundedOrd = roundQtyByUom(lotRes.orderedQty, uomClass);
      const ordMinor = toMinorUnits(roundedOrd, bItem.uom);
      const generatedSurplusMinor = Math.max(0, ordMinor - remainingNetMinor);
      pool.minor += generatedSurplusMinor;
      pool.firstBucketItem = bItem;
      moqCarryForwardPool.set(carryKey, pool);

      bItem.carry_forward_in_qty = fromMinorUnits(absorbedMinor, bItem.uom);
      bItem.net_required_qty = roundQtyByUom(remainingNetQty, uomClass);
      bItem.allocated_wave_qty = roundedOrd;
      bItem.moq_surplus_qty = fromMinorUnits(pool.minor, bItem.uom);
      bItem.carry_forward_surplus_qty = fromMinorUnits(generatedSurplusMinor, bItem.uom);
      bItem.subtotal_cost = bItem.is_rfq ? 0 : Math.round(roundedOrd * Number(bItem.unit_price || 0));
      survivingItems.push(bItem);
    }
    bucket.items = survivingItems;
  }

  // Filter out any wave buckets whose items were 100% absorbed by earlier MOQ carry-forward (preserving at least 1 if all empty below)
  const activeBuckets = sortedBuckets.filter((b) => b.items.length > 0);
  sortedBuckets.length = 0;
  sortedBuckets.push(...activeBuckets);

  // If project has no items allocated yet, generate baseline material prep windows across the project timeline
  if (sortedBuckets.length === 0) {
    const horizonDays = Math.max(7, masterSchedule.production_horizon_days || 30);
    const stage1Days = Math.max(1, Math.round(horizonDays * 0.15));
    const stage2Days = Math.max(stage1Days + 2, Math.round(horizonDays * 0.45));
    const stage3Days = Math.max(stage2Days + 2, Math.round(horizonDays * 0.75));

    const defaultStages = [
      {
        station_id: "STN-PREP",
        station_code: "STN-01",
        station_name: "Initial Raw Material Batch",
        process_name: "Raw Material Inbound & Prep",
        need_date: addDaysIso(masterSchedule.master_start_date, stage1Days),
        priority: "CRITICAL_MAIN" as ManufacturingPriorityTier,
      },
      {
        station_id: "STN-FAB",
        station_code: "STN-02",
        station_name: "Core Sub-Assembly Components",
        process_name: "Component Machining & Sub-Assembly",
        need_date: addDaysIso(masterSchedule.master_start_date, stage2Days),
        priority: "CORE_PROCESS" as ManufacturingPriorityTier,
      },
      {
        station_id: "STN-ASY",
        station_code: "STN-03",
        station_name: "Finishing & Fastener Kit",
        process_name: "Final Assembly & QC Packaging",
        need_date: addDaysIso(masterSchedule.master_start_date, stage3Days),
        priority: "SUPPORTING" as ManufacturingPriorityTier,
      },
    ];

    defaultStages.forEach((st, idx) => {
      sortedBuckets.push({
        stageKey: `BASE-STAGE-${idx + 1}`,
        station_id: st.station_id,
        station_code: st.station_code,
        station_name: st.station_name,
        station_cluster_seq: idx + 1,
        bop_process_summary: st.process_name,
        wot_batch_index: idx + 1,
        wot_lot_start: 1,
        wot_lot_end: totalWotLots,
        wot_lot_numbers: [1],
        wot_lot_range: `WOT Batch ${idx + 1}/${Math.min(3, totalWotLots)}`,
        wot_batch_ratio: 1,
        earliest_order_date: addDaysIso(st.need_date, -(bufferDays + 4)),
        production_need_date: st.need_date,
        supplier_id: null,
        supplier_name: "Pending Vendor Assignment",
        priority_focus: st.priority,
        items: [],
      });
    });
  }

  const todayIso = todayIsoSim;
  const clusterByStationId = new Map(
    stationClusters.map((c) => [c.station_id, c]),
  );

  const finalizedWaves = sortedBuckets.map((bucket, idx) => {
    const seqNum = idx + 1;

    // Sort items inside each wave by priority_tier then step_sequence
    bucket.items.sort((a, b) => {
      if (priorityRank(a.priority_tier) !== priorityRank(b.priority_tier)) {
        return priorityRank(a.priority_tier) - priorityRank(b.priority_tier);
      }
      return (a.step_sequence || 1) - (b.step_sequence || 1);
    });

    const waveQty = Number(
      bucket.items
        .reduce((sum, it) => sum + Number(it.allocated_wave_qty || 0), 0)
        .toFixed(4),
    );
    const waveCost = Math.round(
      bucket.items.reduce((sum, it) => sum + Number(it.subtotal_cost || 0), 0),
    );
    const maxLeadTime = bucket.items.reduce(
      (maxLt, it) => Math.max(maxLt, Number(it.lead_time_days || 4)),
      4,
    );

    const prodNeedDate = bucket.production_need_date;
    // Target Arrival Date = Floor Need Date minus Safety & QC Prep Buffer
    const arrivalDate = addDaysIso(prodNeedDate, -bufferDays);
    // Target Order Release Date = Target Arrival Date minus Max Supplier Lead Time
    const orderDate = addDaysIso(arrivalDate, -maxLeadTime);

    const waveEval = evaluateWaveWorkingDaySchedule({
      orderDate,
      arrivalDate,
      productionNeedDate: prodNeedDate,
      maxLeadTimeDays: maxLeadTime,
      bufferWorkingDays: bufferDays,
      qcBufferDays,
      todayIso,
    });

    const feasibleOrderDate = waveEval.feasible_order_date;
    const feasibleArrivalDate = waveEval.feasible_arrival_date;
    const qcReadyDate = waveEval.qc_ready_date;

    const minCoveredLot =
      bucket.wot_lot_numbers.length > 0
        ? Math.min(...bucket.wot_lot_numbers)
        : bucket.wot_lot_start || 1;
    const maxCoveredLot =
      bucket.wot_lot_numbers.length > 0
        ? Math.max(...bucket.wot_lot_numbers)
        : bucket.wot_lot_end || 1;
    const lotsInWave = Math.max(1, maxCoveredLot - minCoveredLot + 1);
    const coveredUnits = Math.min(
      masterSchedule.target_order_qty,
      lotsInWave * masterSchedule.master_lot_size,
    );
    const resolvedWotLotRange =
      bucket.items.length === 0
        ? bucket.wot_lot_range
        : totalWotLots === 1
          ? `WOT Lot 1/1 (${masterSchedule.target_order_qty} pcs)`
          : minCoveredLot === maxCoveredLot
            ? `WOT Lot #${minCoveredLot}/${totalWotLots} (${coveredUnits} pcs)`
            : `WOT Lot #${minCoveredLot}–#${maxCoveredLot} of ${totalWotLots} (${coveredUnits} pcs)`;
    const resolvedBatchRatio =
      bucket.items.length === 0
        ? bucket.wot_batch_ratio
        : Number((lotsInWave / totalWotLots).toFixed(4));

    const stCluster = clusterByStationId.get(bucket.station_id);
    const processDurationDays = Math.max(
      1,
      Math.ceil(
        ((stCluster?.wot_hours || 6) * lotsInWave) /
          Math.max(1, masterSchedule.shift_hours),
      ),
    );
    const processEndDate = addDaysIso(prodNeedDate, processDurationDays);

    const plannedSlackDays = waveEval.planned_slack_days;
    const feasibleSlackDays = waveEval.feasible_slack_days;
    const bottleneckDelayDays = waveEval.bottleneck_delay_days;
    const isBottleneck = waveEval.is_bottleneck;
    const bottleneckSeverity = waveEval.bottleneck_severity;

    const prevWave = idx > 0 ? sortedBuckets[idx - 1] : null;
    const intervalFromPrevDays = prevWave
      ? Math.max(
          0,
          daysBetweenIso(prevWave.production_need_date, prodNeedDate),
        )
      : 0;

    const uniqueSuppliers = Array.from(
      new Set(
        bucket.items
          .map((it) => it.preferred_supplier_name)
          .filter(Boolean),
      ),
    );
    const supplierName =
      uniqueSuppliers.length === 1
        ? uniqueSuppliers[0]
        : uniqueSuppliers.length > 1
          ? `${uniqueSuppliers[0]} +${uniqueSuppliers.length - 1}`
          : bucket.supplier_name || "Preferred Supplier";
    const supplierId =
      uniqueSuppliers.length === 1
        ? bucket.items.find((it) => it.preferred_supplier_id)?.preferred_supplier_id ||
          bucket.supplier_id ||
          null
        : bucket.supplier_id || null;

    const uniqueItemNames = Array.from(
      new Set(bucket.items.map((it) => it.item_name).filter(Boolean)),
    );
    const materialSummary =
      uniqueItemNames.length === 0
        ? bucket.station_name
        : uniqueItemNames.length === 1
          ? uniqueItemNames[0]
          : `${uniqueItemNames[0]} +${uniqueItemNames.length - 1} SKUs`;

    const uniqueProcesses = Array.from(
      new Set(
        bucket.items
          .map((it) => it.consuming_process_name || it.process_step_name)
          .filter(Boolean),
      ),
    );
    const processSummary =
      uniqueProcesses.length > 0
        ? uniqueProcesses.slice(0, 2).join(" · ")
        : bucket.bop_process_summary;

    // Keep station_focus concise as secondary consuming BOP/batch context for downstream DO/CI compatibility
    const stationFocus = `${processSummary} · ${resolvedWotLotRange}`;

    const orderWindowLabel = `Rel ${formatWaveShortDate(orderDate)} → ETA ${formatWaveShortDate(arrivalDate)} → QC ${formatWaveShortDate(qcReadyDate)} → Need ${formatWaveShortDate(prodNeedDate)}`;

    const bottleneckReason =
      bottleneckSeverity === "CRITICAL"
        ? `Supply Bottleneck: ${supplierName} QC Ready (${waveEval.feasible_qc_ready_date}) exceeds Floor Need (${prodNeedDate}) by ${bottleneckDelayDays}wd (${maxLeadTime}wd vendor LT + ${qcBufferDays}wd QC)`
        : bottleneckSeverity === "WARNING"
          ? `Prep Buffer Compressed: PO Release (${orderDate}) is past due. Remaining floor slack before ${processSummary} (${prodNeedDate}) is ${Math.max(0, feasibleSlackDays)}wd`
          : `Optimal Material Readiness: ${supplierName} QC Ready (${qcReadyDate}) clears ${plannedSlackDays}wd ahead of ${processSummary} (${prodNeedDate})`;

    const criticalCount = bucket.items.filter(
      (it) => it.priority_tier === "CRITICAL_MAIN",
    ).length;
    const coreCount = bucket.items.filter(
      (it) => it.priority_tier === "CORE_PROCESS",
    ).length;
    const supportingCount = bucket.items.filter(
      (it) => it.priority_tier === "SUPPORTING",
    ).length;

    const dominantPriority: ManufacturingPriorityTier =
      criticalCount > 0
        ? "CRITICAL_MAIN"
        : coreCount > 0
          ? "CORE_PROCESS"
          : "SUPPORTING";

    return {
      wave_number: seqNum,
      wave_name: `W${seqNum} · ${supplierName} — ${materialSummary}`,
      supplier_id: supplierId,
      supplier_name: supplierName,
      material_summary: materialSummary,
      order_window_label: orderWindowLabel,
      qc_ready_date: qcReadyDate,
      qc_buffer_days: qcBufferDays,
      schedule_source: productionLinkage.schedule_source,
      station_focus: stationFocus,
      station_id: bucket.station_id,
      station_code: bucket.station_code,
      bop_process_summary: processSummary,
      wot_lot_range: resolvedWotLotRange,
      wot_batch_ratio: resolvedBatchRatio,
      priority_focus: dominantPriority,
      critical_items_count: criticalCount,
      core_items_count: coreCount,
      supporting_items_count: supportingCount,
      max_lead_time_days: maxLeadTime,
      interval_from_prev_days: intervalFromPrevDays,
      target_order_date: orderDate,
      target_arrival_date: arrivalDate,
      production_need_date: prodNeedDate,
      feasible_order_date: feasibleOrderDate,
      feasible_arrival_date: feasibleArrivalDate,
      feasible_qc_ready_date: waveEval.feasible_qc_ready_date,
      process_start_date: prodNeedDate,
      process_end_date: processEndDate,
      process_duration_days: processDurationDays,
      planned_slack_days: plannedSlackDays,
      feasible_slack_days: feasibleSlackDays,
      bottleneck_delay_days: bottleneckDelayDays,
      is_bottleneck: isBottleneck,
      bottleneck_severity: bottleneckSeverity,
      bottleneck_reason: bottleneckReason,
      is_expedite_required: waveEval.is_expedite_required,
      estimated_cost: waveCost,
      total_qty_units: waveQty,
      status: "PLANNED",
      items: bucket.items.map((it) => {
        const itemNeedDate = it.station_need_date || prodNeedDate;
        const itemSched = resolveClampedItemDeliveryDate({
          productionNeedDate: itemNeedDate,
          bufferWorkingDays: bufferDays,
          qcBufferDays,
          leadTimeDays: Number(it.lead_time_days || 4),
          todayIso,
        });
        return {
          ...it,
          id: `PPI-SIM-${seqNum}-${it.source_pr_item_id || it.item_id}-${it.bop_step_id || "STEP"}`,
          wave_number: seqNum,
          target_order_date: itemSched.target_order_date,
          planned_delivery_date: itemSched.target_arrival_date,
          qc_ready_date: itemSched.target_qc_ready_date,
          feasible_delivery_date: itemSched.expected_delivery_date,
          feasible_arrival_date: itemSched.feasible_arrival_date,
          expected_delivery_date: itemSched.expected_delivery_date,
          delay_gap_days: itemSched.delay_gap_days,
          bottleneck_delay_days: itemSched.delay_gap_days,
          is_expedite_required: itemSched.is_expedite_required,
          is_bottleneck: itemSched.is_bottleneck,
        };
      }),
    };
  });

  const avgIntervalDays =
    finalizedWaves.length <= 1
      ? 0
      : Math.max(
          1,
          Math.round(
            finalizedWaves
              .slice(1)
              .reduce((s, w) => s + Number(w.interval_from_prev_days || 0), 0) /
              Math.max(1, finalizedWaves.length - 1),
          ),
        );

  const totalCriticalItems = items.filter(
    (it) => it.priority_tier === "CRITICAL_MAIN",
  ).length;
  const totalCoreItems = items.filter(
    (it) => it.priority_tier === "CORE_PROCESS",
  ).length;
  const totalSupportingItems = items.filter(
    (it) => it.priority_tier === "SUPPORTING",
  ).length;

  const allTimelineDates = [
    todayIso,
    masterSchedule.master_start_date,
    masterSchedule.master_end_date,
    ...finalizedWaves.flatMap((w) => [
      w.target_order_date,
      w.target_arrival_date,
      w.qc_ready_date,
      w.feasible_arrival_date,
      w.production_need_date,
      w.process_end_date,
    ]),
  ].filter(Boolean) as string[];
  allTimelineDates.sort();

  const maxBottleneckDelayDays = finalizedWaves.reduce(
    (m, w) => Math.max(m, Number(w.bottleneck_delay_days || 0)),
    0,
  );

  const ganttCorrelation = {
    timeline_start_date: allTimelineDates[0] || todayIso,
    timeline_end_date:
      allTimelineDates[allTimelineDates.length - 1] ||
      masterSchedule.master_end_date,
    today_date: todayIso,
    master_start_date: masterSchedule.master_start_date,
    master_end_date: masterSchedule.master_end_date,
    total_bottleneck_waves: finalizedWaves.filter(
      (w) => w.bottleneck_severity === "CRITICAL",
    ).length,
    total_warning_waves: finalizedWaves.filter(
      (w) => w.bottleneck_severity === "WARNING",
    ).length,
    total_optimal_waves: finalizedWaves.filter(
      (w) => w.bottleneck_severity === "OPTIMAL",
    ).length,
    max_bottleneck_delay_days: maxBottleneckDelayDays,
    recommended_project_start_date:
      maxBottleneckDelayDays > 0
        ? addDaysIso(masterSchedule.master_start_date, maxBottleneckDelayDays)
        : masterSchedule.master_start_date,
    bop_step_schedules: stepSchedules,
  };

  return {
    project_id: project.id || params.project_id,
    project_name: project.name || params.project_id,
    spk_number: project.resolved_spk_number || project.spk_number || null,
    is_master_set: Boolean(project.is_master_set),
    bop_status: project.bop_status || "PENDING",
    master_start_date: masterSchedule.master_start_date,
    master_end_date: masterSchedule.master_end_date,
    wo_start_date: masterSchedule.master_start_date,
    wo_end_date: masterSchedule.master_end_date,
    target_order_qty: masterSchedule.target_order_qty,
    master_lot_size: masterSchedule.master_lot_size,
    total_wot_lots: totalWotLots,
    release_groups_count: wotReleaseGroups.length,
    release_groups: wotReleaseGroups.map((g) => ({
      group_number: g.groupNumber,
      wot_range: g.wotRangeLabel,
      target_qty: g.totalTargetQty,
      has_tail: g.hasTail,
      wots: g.wots.map((w) => ({
        wot_number: w.wotNumber,
        sequence: w.sequence,
        target_qty: w.targetQty,
        is_tail: w.isTail,
      })),
    })),
    wot_lots_per_wave: wotLotsPerWave,
    shift_hours: masterSchedule.shift_hours,
    factory_factor: masterSchedule.factory_factor,
    wot_cadence_days: masterSchedule.wot_cadence_days,
    production_horizon_days: masterSchedule.production_horizon_days,
    schedule_version_id: latestScheduleV2?.id || null,
    input_hash: currentInputHash,
    bop_steps_count: bopSteps.length,
    station_clusters_count: stationClusters.length,
    station_clusters: stationClusters,
    mrp_summary: mrpSummary,
    takt_summary: taktSummary,
    production_linkage: productionLinkage,
    gantt_correlation: ganttCorrelation,
    source_type: mrpSummary.source_mode,
    strategy_mode: strategyMode,
    wave_strategy: optimalWavePlan.strategyMode,
    wave_optimizer: optimalWavePlan,
    schedule_source: params.wot_lots_per_wave ? "MANUAL_OVERRIDE" : "AUTO_OPTIMIZER",
    order_deadline:
      finalizedWaves.length > 0
        ? finalizedWaves.reduce(
            (minD, w) => (w.target_order_date < minD ? w.target_order_date : minD),
            finalizedWaves[0].target_order_date,
          )
        : masterSchedule.master_start_date,
    total_waves: finalizedWaves.length,
    wave_interval_days: avgIntervalDays,
    lead_time_buffer_days: bufferDays,
    total_items_count: sortedItems.length,
    critical_items_count: totalCriticalItems,
    core_items_count: totalCoreItems,
    supporting_items_count: totalSupportingItems,
    total_lot_qty: totalLotQty,
    total_estimated_budget: finalizedWaves.reduce(
      (s, w) => s + Number(w.estimated_cost || 0),
      0,
    ),
    rfq_items_count: Array.from(
      new Set(sortedItems.filter((it) => it.is_rfq || Number(it.unit_price || 0) <= 0).map((it) => it.item_id)),
    ).length,
    is_budget_final: sortedItems.every((it) => !it.is_rfq && Number(it.unit_price || 0) > 0),
    waves: finalizedWaves,
  };
}

// Helper to resolve or create the Single Master Project PR (in DRAFTED status for Manager Authorization)
export const resolveOrCreateMasterProjectPr = (plan: any, username: string) => {
  let masterPrId: string | null = plan.master_pr_id || null;
  let masterPrNumber: string | null = plan.master_pr_number || null;

  if (masterPrId) {
    const existingMaster = db
      .prepare(
        "SELECT id, pr_number, status FROM purchase_requests WHERE id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0",
      )
      .get(masterPrId) as any;
    if (existingMaster) {
      masterPrNumber = existingMaster.pr_number;
    } else {
      masterPrId = null;
      masterPrNumber = null;
    }
  }

  if (!masterPrId) {
    const wavePr = db
      .prepare(
        `SELECT generated_pr_id FROM procurement_plan_waves
         WHERE plan_id = ? AND generated_pr_id IS NOT NULL
         ORDER BY wave_number ASC LIMIT 1`,
      )
      .get(plan.id) as { generated_pr_id?: string } | undefined;

    if (wavePr?.generated_pr_id) {
      const existingWavePr = db
        .prepare(
          "SELECT id, pr_number FROM purchase_requests WHERE id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0",
        )
        .get(wavePr.generated_pr_id) as any;
      if (existingWavePr) {
        masterPrId = existingWavePr.id;
        masterPrNumber = existingWavePr.pr_number;
      }
    }
  }

  if (!masterPrId) {
    const itemSourcePr = db
      .prepare(
        `SELECT source_pr_id FROM procurement_plan_items
         WHERE plan_id = ? AND source_pr_id IS NOT NULL AND source_pr_id NOT LIKE 'BOM-MRP-%'
         ORDER BY wave_number ASC LIMIT 1`,
      )
      .get(plan.id) as { source_pr_id?: string } | undefined;

    if (itemSourcePr?.source_pr_id) {
      const existingItemPr = db
        .prepare(
          "SELECT id, pr_number FROM purchase_requests WHERE id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0",
        )
        .get(itemSourcePr.source_pr_id) as any;
      if (existingItemPr) {
        masterPrId = existingItemPr.id;
        masterPrNumber = existingItemPr.pr_number;
      }
    }
  }

  if (!masterPrId && plan.project_id) {
    const projPr = db
      .prepare(
        `SELECT id, pr_number FROM purchase_requests
         WHERE project_id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(plan.project_id) as any;
    if (projPr) {
      masterPrId = projPr.id;
      masterPrNumber = projPr.pr_number;
    }
  }

  const prTitle = `Master Procurement PR — ${plan.project_name || plan.project_id} (${plan.plan_code})`;
  const prNotes = `Master Project PR generated from Procurement Plan ${plan.plan_code} (${plan.total_waves || 1} staged delivery waves). Pending Manager Authorization.`;
  const estCost = Number(plan.total_estimated_budget || 0);

  if (!masterPrId) {
    masterPrId = "PR-" + Math.random().toString(36).substring(2, 10);
    masterPrNumber = `PR-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

    db.prepare(
      `INSERT INTO purchase_requests (
         id, pr_number, project_id, title, remarks, requester_name, requested_by, created_by,
         department, category, total_estimated_cost, status, revision_note, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PROCUREMENT', 'PROJECT', ?, 'DRAFTED', NULL, ?)`,
    ).run(
      masterPrId,
      masterPrNumber,
      plan.project_id,
      prTitle,
      prTitle,
      username || "PPIC Planner",
      username || "PPIC Planner",
      username || "PPIC Planner",
      estCost,
      prNotes,
    );
  } else {
    // Ensure Master PR enters DRAFTED state for Manager Authorization unless already ORDERED, and clear revision_note
    db.prepare(
      `UPDATE purchase_requests
       SET status = CASE WHEN status IN ('ORDERED', 'PARTIAL_ORDERED', 'COMPLETED') THEN status ELSE 'DRAFTED' END,
           revision_note = NULL,
           category = COALESCE(NULLIF(category, ''), 'PROJECT'),
           department = COALESCE(NULLIF(department, ''), 'PROCUREMENT'),
           title = COALESCE(NULLIF(title, ''), ?),
           remarks = COALESCE(NULLIF(remarks, ''), ?),
           total_estimated_cost = CASE WHEN ? > 0 THEN ? ELSE total_estimated_cost END
       WHERE id = ?`,
    ).run(prTitle, prTitle, estCost, estCost, masterPrId);

    // Remove any stale unexecuted wave-split pr_items from older archived plans for this Master PR
    db.prepare(
      `DELETE FROM pr_items
       WHERE pr_id = ?
         AND po_id IS NULL
         AND plan_id IS NOT NULL
         AND plan_id != ?`,
    ).run(masterPrId, plan.id);
  }

  db.prepare(
    "UPDATE procurement_plans SET master_pr_id = ?, master_pr_number = ?, revision_note = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).run(masterPrId, masterPrNumber, plan.id);

  return { masterPrId: masterPrId!, masterPrNumber: masterPrNumber! };
};

// Helper to push/sync a wave (and consolidate matching SKUs per delivery date + preferred supplier) into the Single Master Project PR
export const pushWaveToDesignRequestPr = (
  planId: string,
  waveId: string,
  username: string,
) => {
  const plan = db
    .prepare("SELECT * FROM procurement_plans WHERE id = ?")
    .get(planId) as any;
  if (!plan) {
    throw new Error("Procurement Plan not found");
  }

  const wave = db
    .prepare(
      "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
    )
    .get(waveId, planId) as any;
  if (!wave) {
    throw new Error("Wave not found in this plan");
  }

  const waveItems = db
    .prepare(
      "SELECT * FROM procurement_plan_items WHERE wave_id = ? AND plan_id = ? ORDER BY step_sequence ASC",
    )
    .all(waveId, planId) as any[];
  if (waveItems.length === 0) {
    throw new Error("Wave has no items to push to Master PR");
  }

  const todayIsoPush = new Date().toISOString().split("T")[0];
  const bufferDaysPush = Math.max(1, Number(plan.lead_time_buffer_days || 3));

  const { masterPrId, masterPrNumber } = resolveOrCreateMasterProjectPr(
    plan,
    username,
  );

  // Ensure wave status marks synced & each wave item carries up-to-date clamped feasible delivery date
  let waveClampedArrival = wave.feasible_arrival_date || wave.target_arrival_date || todayIsoPush;
  for (const wItem of waveItems) {
    const itemNeedDate = wItem.station_need_date || wave.production_need_date || todayIsoPush;
    const itemSched = resolveClampedItemDeliveryDate({
      productionNeedDate: itemNeedDate,
      bufferWorkingDays: bufferDaysPush,
      leadTimeDays: Number(wItem.lead_time_days || 4),
      todayIso: todayIsoPush,
    });
    const clampedDate = itemSched.expected_delivery_date;
    if (clampedDate > waveClampedArrival) {
      waveClampedArrival = clampedDate;
    }
    db.prepare(
      `UPDATE procurement_plan_items
       SET source_pr_id = ?,
           source_pr_number = ?,
           station_need_date = ?,
           feasible_delivery_date = ?,
           delay_gap_days = ?,
           is_expedite_required = ?
       WHERE id = ?`,
    ).run(
      masterPrId,
      masterPrNumber,
      itemNeedDate,
      clampedDate,
      itemSched.delay_gap_days,
      itemSched.is_expedite_required ? 1 : 0,
      wItem.id,
    );
  }

  db.prepare(
    `UPDATE procurement_plan_waves
     SET status = CASE WHEN status IN ('PO_DRAFTED', 'PO_ISSUED', 'GRN_PARTIAL', 'GRN_RECEIVED') THEN status ELSE 'PR_DRAFTED' END,
         generated_pr_id = ?,
         generated_pr_number = ?,
         feasible_arrival_date = COALESCE(feasible_arrival_date, ?),
         executed_at = COALESCE(executed_at, CURRENT_TIMESTAMP)
     WHERE id = ?`,
  ).run(masterPrId, masterPrNumber, waveClampedArrival, waveId);

  // Consolidate all synced, un-PO'd plan items into Master PR pr_items grouped by (item_id, expected_delivery_date, preferred_supplier_id)
  const syncedPlanItems = db
    .prepare(
      `SELECT ppi.*, pw.wave_number, pw.station_focus, pw.production_need_date, pw.wot_lot_range
       FROM procurement_plan_items ppi
       JOIN procurement_plan_waves pw ON ppi.wave_id = pw.id
       WHERE ppi.plan_id = ?
         AND (ppi.generated_po_id IS NULL OR ppi.generated_po_id = '')
         AND (pw.generated_pr_id IS NOT NULL OR pw.status IN ('PR_DRAFTED', 'PR_AUTHORIZED', 'PR_CREATED', 'PO_DRAFTED', 'PO_ISSUED', 'GRN_PARTIAL', 'GRN_RECEIVED'))
       ORDER BY pw.wave_number ASC, ppi.step_sequence ASC`,
    )
    .all(planId) as any[];

  const openPriRows = db
    .prepare(
      "SELECT * FROM pr_items WHERE pr_id = ? AND po_id IS NULL ORDER BY rowid ASC",
    )
    .all(masterPrId) as any[];
  const openPriById = new Map<string, any>(openPriRows.map((r) => [r.id, r]));

  // Separate out already-locked-to-PO items just in case
  const consolidateGroups = new Map<
    string,
    {
      item_id: string;
      expected_delivery_date: string;
      preferred_supplier_id: string | null;
      preferred_supplier_name: string | null;
      dimension: string;
      spec: string;
      unit_price: number;
      total_qty: number;
      baseline_qty: number;
      target_need_date: string;
      delay_gap_days: number;
      is_expedite_required: boolean;
      lot_sizing_policy: LotSizingPolicy;
      lead_wave_id: string;
      lead_wave_number: number;
      lead_station_focus: string;
      plan_items: any[];
    }
  >();

  for (const pItem of syncedPlanItems) {
    // Skip if its linked pr_item already belongs to an active PO
    const linkedPri =
      pItem.source_pr_item_id &&
      !String(pItem.source_pr_item_id).startsWith("BOM-MRP-")
        ? (db
            .prepare("SELECT id, po_id FROM pr_items WHERE id = ?")
            .get(pItem.source_pr_item_id) as { id: string; po_id?: string | null } | undefined)
        : undefined;
    if (linkedPri?.po_id) continue;

    const itemNeed = pItem.station_need_date || pItem.production_need_date || todayIsoPush;
    const sched = resolveClampedItemDeliveryDate({
      productionNeedDate: itemNeed,
      bufferWorkingDays: bufferDaysPush,
      leadTimeDays: Number(pItem.lead_time_days || 4),
      todayIso: todayIsoPush,
    });
    const effDeliveryDate = pItem.feasible_delivery_date || sched.expected_delivery_date;
    const gKey = `${pItem.item_id}__${effDeliveryDate}__${pItem.preferred_supplier_id || "UNASSIGNED"}`;

    const existingGroup = consolidateGroups.get(gKey);
    if (!existingGroup) {
      consolidateGroups.set(gKey, {
        item_id: pItem.item_id,
        expected_delivery_date: effDeliveryDate,
        preferred_supplier_id: pItem.preferred_supplier_id || null,
        preferred_supplier_name: pItem.preferred_supplier_name || null,
        dimension: pItem.dimension || "",
        spec: pItem.spec || "",
        unit_price: Math.max(0, Number(pItem.unit_price || 0)),
        total_qty: Number(pItem.allocated_wave_qty || 0),
        baseline_qty: Number(pItem.total_project_qty || pItem.allocated_wave_qty || 0),
        target_need_date: itemNeed,
        delay_gap_days: Number(pItem.delay_gap_days ?? sched.delay_gap_days),
        is_expedite_required: Boolean(pItem.is_expedite_required ?? sched.is_expedite_required),
        lot_sizing_policy: normalizeLotSizingPolicy(pItem.lot_sizing_policy),
        lead_wave_id: pItem.wave_id,
        lead_wave_number: Number(pItem.wave_number || 1),
        lead_station_focus: pItem.station_focus || pItem.station_name || "Manufacturing",
        plan_items: [pItem],
      });
    } else {
      existingGroup.total_qty = Number(
        (existingGroup.total_qty + Number(pItem.allocated_wave_qty || 0)).toFixed(4),
      );
      existingGroup.baseline_qty = Math.max(
        existingGroup.baseline_qty,
        Number(pItem.total_project_qty || 0),
      );
      if (itemNeed < existingGroup.target_need_date) {
        existingGroup.target_need_date = itemNeed;
      }
      existingGroup.delay_gap_days = Math.max(
        existingGroup.delay_gap_days,
        Number(pItem.delay_gap_days ?? sched.delay_gap_days),
      );
      existingGroup.is_expedite_required =
        existingGroup.is_expedite_required ||
        Boolean(pItem.is_expedite_required ?? sched.is_expedite_required);
      existingGroup.plan_items.push(pItem);
    }
  }

  const usedPriIds = new Set<string>();

  for (const grp of consolidateGroups.values()) {
    const uniqueWaveNums = Array.from(
      new Set(grp.plan_items.map((x) => Number(x.wave_number || 1))),
    ).sort((a, b) => a - b);

    const sourcesMeta = grp.plan_items.map((x) => ({
      plan_item_id: x.id,
      wave_id: x.wave_id,
      wave_number: Number(x.wave_number || 1),
      bop_step_id: x.bop_step_id || null,
      process_step_name: x.process_step_name || null,
      qty: Number(x.allocated_wave_qty || 0),
      station_need_date: x.station_need_date || grp.target_need_date,
    }));

    const splitLabel =
      grp.plan_items.length === 1
        ? grp.plan_items[0].lot_split_label || `Wave ${grp.lead_wave_number}`
        : `Consolidated (${grp.plan_items.length} allocations · W${uniqueWaveNums.join(",W")})`;

    // Reuse an existing unlocked pr_item from this group if available
    let targetPriId: string | null = null;
    for (const pIt of grp.plan_items) {
      if (
        pIt.source_pr_item_id &&
        openPriById.has(pIt.source_pr_item_id) &&
        !usedPriIds.has(pIt.source_pr_item_id)
      ) {
        targetPriId = pIt.source_pr_item_id;
        break;
      }
    }
    if (!targetPriId) {
      const fallbackPri = openPriRows.find(
        (r) =>
          r.item_id === grp.item_id &&
          !usedPriIds.has(r.id) &&
          (!r.plan_id || r.plan_id === planId),
      );
      if (fallbackPri) targetPriId = fallbackPri.id;
    }

    if (targetPriId) {
      usedPriIds.add(targetPriId);
      db.prepare(
        `UPDATE pr_items
         SET pr_id = ?,
             qty = ?,
             unit_price = ?,
             dimension = ?,
             spec = ?,
             expected_delivery_date = ?,
             feasible_delivery_date = ?,
             target_need_date = ?,
             delay_gap_days = ?,
             is_expedite_required = ?,
             consolidated_sources_json = ?,
             lot_sizing_policy = ?,
             plan_id = ?,
             plan_wave_id = ?,
             wave_number = ?,
             station_focus = ?,
             lot_split_label = ?,
             preferred_supplier_id = ?,
             preferred_supplier_name = ?,
             original_baseline_qty = COALESCE(original_baseline_qty, ?)
         WHERE id = ?`,
      ).run(
        masterPrId,
        grp.total_qty,
        grp.unit_price,
        grp.dimension,
        grp.spec,
        grp.expected_delivery_date,
        grp.expected_delivery_date,
        grp.target_need_date,
        grp.delay_gap_days,
        grp.is_expedite_required ? 1 : 0,
        JSON.stringify(sourcesMeta),
        grp.lot_sizing_policy,
        planId,
        grp.lead_wave_id,
        grp.lead_wave_number,
        grp.lead_station_focus,
        splitLabel,
        grp.preferred_supplier_id,
        grp.preferred_supplier_name,
        grp.baseline_qty,
        targetPriId,
      );
    } else {
      targetPriId = "PRI-" + Math.random().toString(36).substring(2, 10);
      usedPriIds.add(targetPriId);
      db.prepare(
        `INSERT INTO pr_items (
           id, pr_id, item_id, dimension, spec, qty, unit_price,
           expected_delivery_date, feasible_delivery_date, target_need_date,
           delay_gap_days, is_expedite_required, consolidated_sources_json, lot_sizing_policy,
           plan_id, plan_wave_id, wave_number, station_focus, lot_split_label,
           preferred_supplier_id, preferred_supplier_name, original_baseline_qty
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        targetPriId,
        masterPrId,
        grp.item_id,
        grp.dimension,
        grp.spec,
        grp.total_qty,
        grp.unit_price,
        grp.expected_delivery_date,
        grp.expected_delivery_date,
        grp.target_need_date,
        grp.delay_gap_days,
        grp.is_expedite_required ? 1 : 0,
        JSON.stringify(sourcesMeta),
        grp.lot_sizing_policy,
        planId,
        grp.lead_wave_id,
        grp.lead_wave_number,
        grp.lead_station_focus,
        splitLabel,
        grp.preferred_supplier_id,
        grp.preferred_supplier_name,
        grp.baseline_qty,
      );
    }

    for (const pIt of grp.plan_items) {
      db.prepare(
        "UPDATE procurement_plan_items SET source_pr_item_id = ?, source_pr_id = ?, source_pr_number = ? WHERE id = ?",
      ).run(targetPriId, masterPrId, masterPrNumber, pIt.id);
    }
  }

  // Remove stale unlocked duplicate pr_items on this plan that were merged into consolidated lines
  for (const stalePri of openPriRows) {
    if (stalePri.plan_id === planId && !usedPriIds.has(stalePri.id)) {
      db.prepare("DELETE FROM pr_items WHERE id = ? AND po_id IS NULL").run(stalePri.id);
    }
  }

  // Sync purchase_requests header earliest expected_delivery_date & total_estimated_cost
  const prHeaderAgg = db
    .prepare(
      `SELECT MIN(COALESCE(feasible_delivery_date, expected_delivery_date)) as min_eta,
              COALESCE(SUM(qty * unit_price), 0) as total_cost
       FROM pr_items WHERE pr_id = ?`,
    )
    .get(masterPrId) as { min_eta?: string | null; total_cost?: number } | undefined;
  if (prHeaderAgg) {
    db.prepare(
      `UPDATE purchase_requests
       SET expected_delivery_date = COALESCE(?, expected_delivery_date),
           total_estimated_cost = CASE WHEN ? > 0 THEN ? ELSE total_estimated_cost END
       WHERE id = ?`,
    ).run(
      prHeaderAgg.min_eta || null,
      Number(prHeaderAgg.total_cost || 0),
      Number(prHeaderAgg.total_cost || 0),
      masterPrId,
    );
  }

  reconcileWaveAndPlanLifecycleByWaveId(waveId);

  return {
    wave_id: waveId,
    wave_number: wave.wave_number,
    pr_id: masterPrId,
    pr_number: masterPrNumber,
    pr_status: "DRAFTED",
    expected_delivery_date: waveClampedArrival,
    production_need_date: wave.production_need_date,
    items_count: waveItems.length,
  };
};


/**
 * Re-computes each PLANNED wave's `production_need_date`, `target_arrival_date` (Station Start - Buffer),
 * and `target_order_date` directly from the latest Setup & Master Station Schedule and WOT Lot Cadence.
 */
export function syncPlanWavesWithMasterDatesByPlanId(
  planId: string,
  username = "System",
): {
  ok: boolean;
  status?: number;
  error?: string;
  plan_id?: string;
  plan_code?: string;
  wo_start_date?: string;
  wo_end_date?: string;
  wave_interval_days?: number;
  synced_waves_count?: number;
  message?: string;
} {
  ensureProcurementPlanSchema();
  const plan = db
    .prepare("SELECT * FROM procurement_plans WHERE id = ?")
    .get(planId) as any;
  if (!plan) {
    return { ok: false, status: 404, error: "Procurement Plan not found" };
  }

  const { masterSchedule, stationClusters, stepSchedules } =
    resolveProjectManufacturingContext(plan.project_id);

  const waves = db
    .prepare(
      "SELECT * FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC",
    )
    .all(planId) as any[];

  if (waves.length === 0) {
    return { ok: false, status: 400, error: "No waves found in plan" };
  }

  const planItems = db
    .prepare("SELECT * FROM procurement_plan_items WHERE plan_id = ?")
    .all(planId) as any[];

  const bufferDays = Math.max(1, Number(plan.lead_time_buffer_days || 3));
  const stationById = new Map(stationClusters.map((c) => [c.station_id, c]));
  const stepById = new Map(stepSchedules.map((s) => [s.step_id, s]));

  let syncedWavesCount = 0;
  const updatedNeedDates: string[] = [];

  db.transaction(() => {
    for (let idx = 0; idx < waves.length; idx++) {
      const w = waves[idx];
      if (w.status !== "PLANNED") {
        updatedNeedDates.push(w.production_need_date);
        continue;
      }

      const wItems = planItems.filter((it) => it.wave_id === w.id);
      const maxLeadTime = wItems.reduce(
        (m, it) => Math.max(m, Number(it.lead_time_days || 4)),
        4,
      );

      // Determine earliest station start date among items in this wave from Setup Master
      let earliestStationDate = masterSchedule.master_start_date;
      const itemStationDates: string[] = [];

      wItems.forEach((it) => {
        if (it.bop_step_id && stepById.has(it.bop_step_id)) {
          itemStationDates.push(
            stepById.get(it.bop_step_id)!.station_start_date,
          );
        } else if (it.station_id && stationById.has(it.station_id)) {
          itemStationDates.push(stationById.get(it.station_id)!.start_date);
        } else if (it.step_sequence) {
          const matchedStep = stepSchedules.find(
            (s) => s.step_sequence === Number(it.step_sequence),
          );
          if (matchedStep) {
            itemStationDates.push(matchedStep.station_start_date);
          }
        }
      });

      if (itemStationDates.length > 0) {
        itemStationDates.sort();
        earliestStationDate = itemStationDates[0];
      } else if (w.station_id && stationById.has(w.station_id)) {
        earliestStationDate = stationById.get(w.station_id)!.start_date;
      } else if (idx > 0) {
        const fallbackOffset = Math.round(
          idx * Math.max(2, masterSchedule.wot_cadence_days || 3),
        );
        earliestStationDate = addDaysIso(
          masterSchedule.master_start_date,
          fallbackOffset,
        );
      }

      // Parse WOT lot start from wot_lot_range if present (e.g., "WOT Lot #3–#4")
      let wotLotOffsetDays = 0;
      const lotMatch = String(w.wot_lot_range || "").match(/#(\d+)/);
      if (lotMatch && Number(lotMatch[1]) > 1) {
        const startLotNum = Number(lotMatch[1]);
        wotLotOffsetDays = Math.round(
          (startLotNum - 1) * masterSchedule.wot_cadence_days,
        );
      }

      const prodNeedDate = addDaysIso(earliestStationDate, wotLotOffsetDays);
      const qcBufferSync = resolveQcBufferDays(bufferDays);
      const waveSched = resolveClampedItemDeliveryDate({
        productionNeedDate: prodNeedDate,
        bufferWorkingDays: bufferDays,
        qcBufferDays: qcBufferSync,
        leadTimeDays: maxLeadTime,
        todayIso: new Date().toISOString().split("T")[0],
      });

      updatedNeedDates.push(prodNeedDate);

      db.prepare(
        `UPDATE procurement_plan_waves
         SET target_order_date = ?,
             target_arrival_date = ?,
             qc_ready_date = ?,
             qc_buffer_days = ?,
             production_need_date = ?,
             feasible_order_date = ?,
             feasible_arrival_date = ?,
             bottleneck_delay_days = ?,
             is_expedite_required = ?,
             schedule_source = 'PRODUCTION_PLAN_SYNCED'
         WHERE id = ?`,
      ).run(
        waveSched.target_order_date,
        waveSched.target_arrival_date,
        waveSched.target_qc_ready_date,
        qcBufferSync,
        prodNeedDate,
        waveSched.feasible_order_date,
        waveSched.expected_delivery_date,
        waveSched.delay_gap_days,
        waveSched.is_expedite_required ? 1 : 0,
        w.id,
      );

      for (const wIt of wItems) {
        const itSched = resolveClampedItemDeliveryDate({
          productionNeedDate: prodNeedDate,
          bufferWorkingDays: bufferDays,
          leadTimeDays: Number(wIt.lead_time_days || 4),
          todayIso: new Date().toISOString().split("T")[0],
        });
        db.prepare(
          `UPDATE procurement_plan_items
           SET station_need_date = ?,
               feasible_delivery_date = ?,
               delay_gap_days = ?,
               is_expedite_required = ?
           WHERE id = ?`,
        ).run(
          prodNeedDate,
          itSched.expected_delivery_date,
          itSched.delay_gap_days,
          itSched.is_expedite_required ? 1 : 0,
          wIt.id,
        );
        if (wIt.source_pr_item_id && !String(wIt.source_pr_item_id).startsWith("BOM-MRP-")) {
          db.prepare(
            `UPDATE pr_items
             SET expected_delivery_date = ?,
                 feasible_delivery_date = ?,
                 target_need_date = ?,
                 delay_gap_days = ?,
                 is_expedite_required = ?
             WHERE id = ? AND po_id IS NULL`,
          ).run(
            itSched.expected_delivery_date,
            itSched.expected_delivery_date,
            prodNeedDate,
            itSched.delay_gap_days,
            itSched.is_expedite_required ? 1 : 0,
            wIt.source_pr_item_id,
          );
        }
      }

      syncedWavesCount++;
    }

    const avgInterval =
      updatedNeedDates.length <= 1
        ? 0
        : Math.max(
            1,
            Math.round(
              daysBetweenIso(
                updatedNeedDates[0],
                updatedNeedDates[updatedNeedDates.length - 1],
              ) / Math.max(1, updatedNeedDates.length - 1),
            ),
          );

    const latestSchedV2 = getLatestScheduleVersionV2(plan.project_id);
    const refreshedInputHash = computeProjectPlanningInputHash(plan.project_id);

    db.prepare(
      `UPDATE procurement_plans
       SET wave_interval_days = ?,
           master_lot_size = ?,
           total_wot_lots = ?,
           shift_hours = ?,
           factory_factor = ?,
           schedule_version_id = COALESCE(?, schedule_version_id),
           input_hash = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).run(
      avgInterval,
      masterSchedule.master_lot_size,
      masterSchedule.total_wot_lots,
      masterSchedule.shift_hours,
      masterSchedule.factory_factor,
      latestSchedV2?.id || null,
      refreshedInputHash,
      planId,
    );
  })();

  if (syncedWavesCount > 0) {
    logAudit(
      username,
      "SYNC_PLAN_WAVE_DATES",
      "PROCUREMENT_PLAN",
      planId,
      `Synchronized ${plan.plan_code} (${syncedWavesCount} PLANNED wave(s)) with Setup & Master Station Schedule (${masterSchedule.master_start_date} -> ${masterSchedule.master_end_date})`,
    );
  }

  return {
    ok: true,
    plan_id: planId,
    plan_code: plan.plan_code,
    wo_start_date: masterSchedule.master_start_date,
    wo_end_date: masterSchedule.master_end_date,
    wave_interval_days: Math.round(masterSchedule.wot_cadence_days || 3),
    synced_waves_count: syncedWavesCount,
    message: `Wave arrival & need dates synchronized to Setup Master Station Schedule (${masterSchedule.master_start_date} → ${masterSchedule.master_end_date})`,
  };
}

export function syncProjectPlannedWavesWithMasterDates(
  projectId: string,
  username = "System",
) {
  try {
    ensureProcurementPlanSchema();
    const { project } = resolveProjectManufacturingContext(projectId);
    const actualProjectId = project.id || projectId;

    const activePlan = db
      .prepare(
        `SELECT id FROM procurement_plans
         WHERE (project_id = ? OR spk_number = ?)
           AND status != 'ARCHIVED'
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get(
        actualProjectId,
        project.resolved_spk_number || project.spk_number || actualProjectId,
      ) as { id: string } | undefined;

    if (!activePlan?.id) {
      return null;
    }

    return syncPlanWavesWithMasterDatesByPlanId(activePlan.id, username);
  } catch (err) {
    console.warn("Failed to auto-sync project planned waves on commit:", err);
    return null;
  }
}
