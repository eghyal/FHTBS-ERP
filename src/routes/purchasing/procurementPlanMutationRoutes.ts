import { Router } from "express";
import db from "../../db/database.ts";
import { requireRole } from "../../middleware/auth.ts";
import { logAudit } from "../../utils/audit.ts";
import { outboxService } from "../../services/outboxService.ts";
import {
  calculateFinancialBreakdown,
  type TaxScheme,
} from "../../services/financialCalculationService.ts";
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
  resolveUomClass,
  roundQtyByUom,
  type LotSizingPolicy,
} from "../../utils/procurementCalculator.ts";
import { evaluatePpicTaktAndCapacity } from "../../utils/taktTimeCalculator.ts";
import {
  PROCUREMENT_PLAN_ROLES,
  addDaysIso,
  daysBetweenIso,
  normalizeStrategyMode,
  normalizePriorityTier,
  priorityRank,
  generateNextPlanCode,
  ensureProcurementPlanSchema,
  reconcileWaveAndPlanLifecycleByWaveId,
  reconcileWaveAndPlanLifecycleByPo,
  rollbackPrItemsForPlanOrWave,
  resolveProjectManufacturingContext,
  buildManufacturingWaveSimulation,
  resolveOrCreateMasterProjectPr,
  pushWaveToDesignRequestPr,
  syncPlanWavesWithMasterDatesByPlanId,
  resolveSsotPriceFromDb,
  type ManufacturingPriorityTier,
} from "../../services/procurementPlanEngineService.ts";
import {
  computeProjectPlanningInputHash,
  getLatestScheduleVersionV2,
} from "../../services/production/productionSchedulerV2.ts";
import {
  DeliveryArError,
  getShippableWotsForProject,
  releaseFinishedWotToFg,
  createAndReserveManifest,
  postInvoiceFromEntitlements,
  quarantineLegacyWaveDeliveries,
} from "../../services/sales/deliveryManifestArService.ts";

export function registerProcurementPlanMutationRoutes(purchasingRouter: Router) {
  ensureProcurementPlanSchema();

  // 3. Simulate a Manufacturing Procurement Plan (from Setup Master + PR/BOM + BOP Process Priority)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/simulate",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const {
          project_id,
          strategy_mode = "BOP_STAGE_AND_WOT_LOT",
          wot_lots_per_wave,
          lead_time_buffer_days = 3,
        } = req.body || {};

        if (!project_id) {
          return res.status(400).json({ error: "project_id is required" });
        }

        const simulation = buildManufacturingWaveSimulation({
          project_id: String(project_id),
          strategy_mode: normalizeStrategyMode(strategy_mode),
          wot_lots_per_wave: wot_lots_per_wave
            ? Number(wot_lots_per_wave)
            : undefined,
          lead_time_buffer_days: Number(lead_time_buffer_days) || 3,
        });

        res.json(simulation);
      } catch (error: any) {
        console.error("Failed to simulate manufacturing procurement plan:", error);
        res.status(500).json({
          error: error.message || "Failed to simulate procurement plan",
        });
      }
    },
  );

  // 4. Save a Manufacturing Procurement Plan & Lock PR Items (splitting pr_items per wave)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        const {
          project_id,
          project_name,
          spk_number,
          plan_name,
          strategy_mode = "BOP_STAGE_AND_WOT_LOT",
          wot_lots_per_wave = 1,
          master_lot_size = 10,
          total_wot_lots = 1,
          shift_hours = 8,
          factory_factor = 85,
          lead_time_buffer_days = 3,
          wave_interval_days = 5,
          notes = "",
          waves = [],
          wave_strategy = "OPTIMAL_WAVE",
          auto_wave_snapshot_json = null,
          order_deadline = null,
          schedule_source = "AUTO_OPTIMIZER",
          expected_input_hash = null,
          schedule_version_id = null,
          input_hash = null,
        } = req.body || {};

        if (!project_id || !Array.isArray(waves) || waves.length === 0) {
          return res.status(400).json({
            error: "project_id and at least one wave are required",
          });
        }

        // ISA-95 Engineering Readiness Hard-Stop: Require BOM & BOP Authorized + 100% BOM-to-BOP allocation
        const projectRow = db
          .prepare("SELECT id, name, bom_status, bop_status FROM projects WHERE id = ? OR spk_number = ? LIMIT 1")
          .get(project_id, project_id) as any;

        const resolvedProjectId = String(projectRow?.id || project_id);
        const currentInputHash = computeProjectPlanningInputHash(resolvedProjectId);
        const clientExpectedHash = expected_input_hash || input_hash;
        if (
          clientExpectedHash &&
          String(clientExpectedHash).trim() !== "" &&
          String(clientExpectedHash) !== currentInputHash
        ) {
          return res.status(409).json({
            error:
              "Perubahan BOM, BOP, jadwal Setup Master, atau harga/lead-time supplier terdeteksi sejak simulasi terakhir. Jalankan ulang simulasi sebelum menyimpan Procurement Plan.",
            stale_schedule_conflict: true,
            expected_input_hash: String(clientExpectedHash),
            current_input_hash: currentInputHash,
          });
        }
        const resolvedScheduleVersionId =
          schedule_version_id || getLatestScheduleVersionV2(resolvedProjectId)?.id || null;

        if (projectRow && !["GENERAL", "CONSUMABLE", "TRANSPORTATION", "OTHERS"].includes(String(projectRow.id).toUpperCase())) {
          const bomSt = String(projectRow.bom_status || "DRAFT").toUpperCase();
          const bopSt = String(projectRow.bop_status || "DRAFT").toUpperCase();
          if (bomSt !== "AUTHORIZED" || bopSt !== "AUTHORIZED") {
            return res.status(400).json({
              error: `HARD STOP (ISA-95 Gate 1): Submit Procurement Plan & Master PR diblokir sebelum BOM (${bomSt}) dan BOP (${bopSt}) keduanya berstatus AUTHORIZED.`,
              readiness_blocked: true,
            });
          }

          const readinessCtx = resolveProjectManufacturingContext(projectRow.id);
          const unalloc = readinessCtx.mrpSummary.unallocated_bom_items || [];
          if (unalloc.length > 0) {
            return res.status(400).json({
              error: `HARD STOP (BOP Allocation Gate): ${unalloc.length} material BOM (${unalloc.slice(0, 3).map((u) => u.item_code).join(", ")}) belum dialokasikan 100% ke kartu produk BOP. Selesaikan alokasi di Engineering BOP terlebih dahulu.`,
              readiness_blocked: true,
              unallocated_bom_items: unalloc,
            });
          }
        }

        // Strict 100% BOM/PR Quantity Reconciliation & Working-Day Integrity Gate
        for (const w of waves) {
          const ordDate = snapToWorkingDayIso(w.target_order_date || w.target_arrival_date, "PREV");
          const arrDate = snapToWorkingDayIso(w.target_arrival_date || ordDate, "PREV");
          if (ordDate > arrDate) {
            return res.status(400).json({
              error: `Wave ${w.wave_number || "?"}: Target Order Date (${ordDate}) cannot be after Target Arrival Date (${arrDate}).`,
            });
          }
          for (const it of w.items || []) {
            if (!Number.isFinite(Number(it.allocated_wave_qty)) || Number(it.allocated_wave_qty) <= 0) {
              return res.status(400).json({
                error: `Wave ${w.wave_number || "?"}: Item "${it.item_name || it.item_code}" must have a positive allocated quantity (> 0).`,
              });
            }
          }
        }

        const reconciliationCheck = evaluateProcurementReconciliation(waves);
        if (!reconciliationCheck.isFullyReconciled) {
          const firstBad = reconciliationCheck.unbalancedRows[0];
          return res.status(400).json({
            error: `100% BOM/PR Reconciliation Required (${reconciliationCheck.unbalancedCount} unbalanced item${reconciliationCheck.unbalancedCount > 1 ? "s" : ""}): ${firstBad.item_code} (${firstBad.item_name}) has ${firstBad.balance_reason}. Rebalance quantities to 100% before submitting.`,
            reconciliation_failed: true,
            unbalanced_items: reconciliationCheck.unbalancedRows,
          });
        }

        const existingActivePlan = db
          .prepare(
            "SELECT id, plan_code, master_pr_id, master_pr_number, status FROM procurement_plans WHERE project_id = ? AND status != 'ARCHIVED' ORDER BY created_at DESC LIMIT 1",
          )
          .get(project_id) as
          | {
              id: string;
              plan_code: string;
              master_pr_id: string | null;
              master_pr_number: string | null;
              status: string;
            }
          | undefined;

        const planId = "PPLAN-" + Math.random().toString(36).substring(2, 10);
        const planCode = existingActivePlan?.plan_code || generateNextPlanCode();
        const normalizedMode = normalizeStrategyMode(strategy_mode);
        const masterLotSizeVal = Math.max(1, Number(master_lot_size) || 10);
        const wotLotsPerWaveVal = Math.max(1, Number(wot_lots_per_wave) || 1);

        let totalLotQty = 0;
        let totalBudget = 0;
        const uniqueItemIds = new Set<string>();
        const rfqItemIds = new Set<string>();
        const ssotCacheByItemSup = new Map<string, ReturnType<typeof resolveSsotPriceFromDb>>();
        const getCachedSsot = (itemId: string, supplierId?: string | null, qty?: number) => {
          const k = `${itemId}::${supplierId || ""}`;
          let resSsot = ssotCacheByItemSup.get(k);
          if (!resSsot) {
            resSsot = resolveSsotPriceFromDb(itemId, supplierId, qty);
            ssotCacheByItemSup.set(k, resSsot);
          }
          return resSsot;
        };

        waves.forEach((w: any) => {
          (w.items || []).forEach((it: any) => {
            const q = Number(it.allocated_wave_qty || 0);
            const ssot = getCachedSsot(it.item_id, it.preferred_supplier_id, q);
            const p = ssot.is_rfq ? 0 : ssot.unit_price;
            totalLotQty += q;
            totalBudget += q * p;
            if (it.item_id) {
              uniqueItemIds.add(it.item_id);
              if (ssot.is_rfq || p <= 0) rfqItemIds.add(it.item_id);
            }
          });
        });

        const insertPlan = db.prepare(`
          INSERT INTO procurement_plans (
            id, plan_code, project_id, project_name, spk_number, plan_name,
            source_type, strategy_mode, wave_strategy, auto_wave_snapshot_json,
            order_deadline, schedule_source, total_waves,
            wot_lots_per_wave, master_lot_size, total_wot_lots, shift_hours, factory_factor,
            lead_time_buffer_days, wave_interval_days,
            total_items_count, total_lot_qty, total_estimated_budget,
            rfq_items_count, is_budget_final, ssot_migrated_at,
            schedule_version_id, input_hash,
            master_pr_id, master_pr_number,
            status, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, 'PR_QUEUE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, 'PR_CREATED', ?, ?)
        `);

        const insertWave = db.prepare(`
          INSERT INTO procurement_plan_waves (
            id, plan_id, wave_number, wave_name, station_focus,
            station_id, station_code, bop_process_summary, wot_lot_range, wot_batch_ratio,
            priority_focus, critical_items_count, core_items_count, supporting_items_count,
            target_order_date, target_arrival_date, production_need_date,
            feasible_order_date, feasible_arrival_date, bottleneck_delay_days, is_expedite_required,
            target_fg_delivery_date, target_fg_lot_qty, fg_delivery_status,
            estimated_cost, total_qty_units, status,
            supplier_id, supplier_name, material_summary, order_window_label,
            qc_ready_date, qc_buffer_days, schedule_source
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, 'PR_CREATED', ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertItem = db.prepare(`
          INSERT INTO procurement_plan_items (
            id, plan_id, wave_id, wave_number, item_id, item_code, item_name,
            dimension, spec, uom, uom_class, total_project_qty, allocated_wave_qty,
            unit_price, subtotal_cost, price_source, price_as_of, is_rfq,
            lead_time_days,
            process_step_name, step_sequence, bop_step_id, station_id, station_name, bom_id,
            priority_tier, priority_score, priority_reason,
            downstream_process_count, total_process_count, float_hours,
            is_priority_manual_override, is_critical_path,
            process_allocation_fraction, station_need_date,
            preferred_supplier_id, preferred_supplier_name,
            source_pr_id, source_pr_number, source_pr_item_id, lot_split_label,
            moq, net_required_qty, moq_surplus_qty,
            feasible_delivery_date, delay_gap_days, is_expedite_required,
            lot_sizing_policy, safety_stock_qty, open_po_credit_qty,
            contention_shortfall_qty, nettable_free_stock_qty
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        let syncedMasterPrId: string | null = existingActivePlan?.master_pr_id || null;
        let syncedMasterPrNumber: string | null = existingActivePlan?.master_pr_number || null;
        const todayIsoPlanSave = new Date().toISOString().split("T")[0];
        const bufferDaysPlanSave = Math.max(1, Number(lead_time_buffer_days) || 3);

        const tx = db.transaction(() => {
          if (existingActivePlan) {
            rollbackPrItemsForPlanOrWave({ planId: existingActivePlan.id });
            db.prepare(
              "UPDATE procurement_plans SET status = 'ARCHIVED', plan_code = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            ).run(
              `${existingActivePlan.plan_code}-REV-${existingActivePlan.id.slice(-4)}`,
              existingActivePlan.id,
            );
          }

          insertPlan.run(
            planId,
            planCode,
            project_id,
            project_name || project_id,
            spk_number || null,
            plan_name || `Manufacturing Wave Plan — ${project_name || project_id}`,
            normalizedMode,
            String(wave_strategy || "OPTIMAL_WAVE"),
            auto_wave_snapshot_json
              ? typeof auto_wave_snapshot_json === "string"
                ? auto_wave_snapshot_json
                : JSON.stringify(auto_wave_snapshot_json)
              : null,
            order_deadline || null,
            String(schedule_source || "AUTO_OPTIMIZER"),
            waves.length,
            wotLotsPerWaveVal,
            masterLotSizeVal,
            Math.max(1, Number(total_wot_lots) || 1),
            Math.max(1, Number(shift_hours) || 8),
            Math.max(20, Number(factory_factor) || 85),
            bufferDaysPlanSave,
            Math.max(0, Number(wave_interval_days) || 0),
            uniqueItemIds.size,
            totalLotQty,
            totalBudget,
            rfqItemIds.size,
            rfqItemIds.size === 0 ? 1 : 0,
            resolvedScheduleVersionId,
            currentInputHash,
            existingActivePlan?.master_pr_id || null,
            existingActivePlan?.master_pr_number || null,
            notes || null,
            username,
          );

          const preparedWaves = waves.map((w: any, wIdx: number) => ({
            ...w,
            waveId: "PWAVE-" + Math.random().toString(36).substring(2, 10),
            waveNumber: Number(w.wave_number) || wIdx + 1,
          }));

          const allocationsByPrItemId = new Map<
            string,
            {
              waveId: string;
              waveNumber: number;
              arrivalDate: string;
              planItemId: string;
              qty: number;
              unitPrice: number;
              rawItem: any;
            }[]
          >();

          for (const pw of preparedWaves) {
            const waveItems = Array.isArray(pw.items) ? pw.items : [];
            const waveQty = waveItems.reduce(
              (s: number, it: any) => s + Number(it.allocated_wave_qty || 0),
              0,
            );
            const waveCost = waveItems.reduce((s: number, it: any) => {
              const q = Number(it.allocated_wave_qty || 0);
              const ssot = getCachedSsot(it.item_id, it.preferred_supplier_id, q);
              return s + q * (ssot.is_rfq ? 0 : ssot.unit_price);
            }, 0);

            const criticalCount = waveItems.filter(
              (it: any) =>
                normalizePriorityTier(it.priority_tier) === "CRITICAL_MAIN",
            ).length;
            const coreCount = waveItems.filter(
              (it: any) =>
                normalizePriorityTier(it.priority_tier) === "CORE_PROCESS",
            ).length;
            const supportingCount = waveItems.filter(
              (it: any) =>
                normalizePriorityTier(it.priority_tier) === "SUPPORTING",
            ).length;

            const arrivalDate =
              pw.target_arrival_date || todayIsoPlanSave;
            const prodNeedDate =
              pw.production_need_date || arrivalDate;
            const waveMaxLt = waveItems.reduce(
              (m: number, it: any) => Math.max(m, Number(it.lead_time_days || 4)),
              4,
            );
            const waveSched = resolveClampedItemDeliveryDate({
              productionNeedDate: prodNeedDate,
              bufferWorkingDays: bufferDaysPlanSave,
              leadTimeDays: waveMaxLt,
              todayIso: todayIsoPlanSave,
            });
            const fgDeliveryDate =
              pw.target_fg_delivery_date ||
              addDaysIso(
                prodNeedDate,
                Math.max(2, Number(pw.process_duration_days || 3)),
              );
            const fgLotQty =
              Number(pw.target_fg_lot_qty) > 0
                ? Number(pw.target_fg_lot_qty)
                : Math.max(
                    1,
                    Math.round(
                      masterLotSizeVal *
                        wotLotsPerWaveVal *
                        Number(pw.wot_batch_ratio || 1),
                    ),
                  );

            const waveQcBufferDays =
              Number.isFinite(Number(pw.qc_buffer_days)) && Number(pw.qc_buffer_days) >= 0
                ? Number(pw.qc_buffer_days)
                : resolveQcBufferDays(bufferDaysPlanSave);
            const waveQcReadyDate =
              pw.qc_ready_date ||
              (waveQcBufferDays > 0
                ? addDaysIso(arrivalDate, waveQcBufferDays)
                : arrivalDate);
            const uniqueSuppliersPw = Array.from(
              new Set(waveItems.map((it: any) => it.preferred_supplier_name).filter(Boolean)),
            );
            const resolvedSupNamePw =
              pw.supplier_name ||
              (uniqueSuppliersPw.length === 1
                ? String(uniqueSuppliersPw[0])
                : uniqueSuppliersPw.length > 1
                  ? `${uniqueSuppliersPw[0]} +${uniqueSuppliersPw.length - 1}`
                  : "Preferred Supplier");
            const resolvedSupIdPw =
              pw.supplier_id ||
              (uniqueSuppliersPw.length === 1
                ? waveItems.find((it: any) => it.preferred_supplier_id)?.preferred_supplier_id ||
                  null
                : null);
            const uniqueItemsPw = Array.from(
              new Set(waveItems.map((it: any) => it.item_name).filter(Boolean)),
            );
            const resolvedMatSummaryPw =
              pw.material_summary ||
              (uniqueItemsPw.length === 0
                ? pw.station_focus || "Material Batch"
                : uniqueItemsPw.length === 1
                  ? String(uniqueItemsPw[0])
                  : `${uniqueItemsPw[0]} +${uniqueItemsPw.length - 1} SKUs`);
            const resolvedOrderWindowPw =
              pw.order_window_label ||
              `Rel ${(pw.target_order_date || waveSched.target_order_date).slice(5)} → ETA ${arrivalDate.slice(5)} → QC ${waveQcReadyDate.slice(5)} → Need ${prodNeedDate.slice(5)}`;

            insertWave.run(
              pw.waveId,
              planId,
              pw.waveNumber,
              pw.wave_name || `W${pw.waveNumber} · ${resolvedSupNamePw} — ${resolvedMatSummaryPw}`,
              pw.station_focus || "Manufacturing Stage",
              pw.station_id || null,
              pw.station_code || null,
              pw.bop_process_summary || pw.station_focus || "Process Stage",
              pw.wot_lot_range || "Full Lot",
              Number(pw.wot_batch_ratio || 1),
              normalizePriorityTier(pw.priority_focus),
              criticalCount,
              coreCount,
              supportingCount,
              pw.target_order_date || waveSched.target_order_date,
              arrivalDate,
              prodNeedDate,
              pw.feasible_order_date || waveSched.feasible_order_date,
              pw.feasible_arrival_date || waveSched.expected_delivery_date,
              Number(pw.bottleneck_delay_days ?? waveSched.delay_gap_days),
              pw.is_expedite_required ?? waveSched.is_expedite_required ? 1 : 0,
              fgDeliveryDate,
              fgLotQty,
              waveCost,
              waveQty,
              resolvedSupIdPw,
              resolvedSupNamePw,
              resolvedMatSummaryPw,
              resolvedOrderWindowPw,
              waveQcReadyDate,
              waveQcBufferDays,
              pw.schedule_source || "PRODUCTION_PLAN_SYNCED",
            );

            for (const it of waveItems) {
              const planItemId =
                "PPITM-" + Math.random().toString(36).substring(2, 10);
              const uomClass = resolveUomClass(it.uom, it.uom_class);
              const allocQty = roundQtyByUom(
                Math.max(0.01, Number(it.allocated_wave_qty || 1)),
                uomClass,
              );
              const ssotIt = getCachedSsot(it.item_id, it.preferred_supplier_id, allocQty);
              const unitPrice = ssotIt.is_rfq ? 0 : ssotIt.unit_price;
              const normPriority = normalizePriorityTier(it.priority_tier);
              const itemNeedDate = it.station_need_date || prodNeedDate;
              const itemSched = resolveClampedItemDeliveryDate({
                productionNeedDate: itemNeedDate,
                bufferWorkingDays: bufferDaysPlanSave,
                leadTimeDays: Number(it.lead_time_days || 4),
                todayIso: todayIsoPlanSave,
              });
              const clampedDeliveryDate =
                it.feasible_delivery_date && it.feasible_delivery_date >= todayIsoPlanSave
                  ? String(it.feasible_delivery_date).slice(0, 10)
                  : itemSched.expected_delivery_date;

              insertItem.run(
                planItemId,
                planId,
                pw.waveId,
                pw.waveNumber,
                it.item_id,
                it.item_code || it.item_id,
                it.item_name || "Material",
                it.dimension || "",
                it.spec || "",
                it.uom || "PCS",
                uomClass,
                Number(it.total_project_qty || allocQty),
                allocQty,
                unitPrice,
                allocQty * unitPrice,
                ssotIt.price_source,
                ssotIt.price_as_of,
                ssotIt.is_rfq ? 1 : 0,
                Number(it.lead_time_days || 4),
                it.process_step_name || "Manufacturing",
                Number(it.step_sequence || 1),
                it.bop_step_id || null,
                it.station_id || pw.station_id || null,
                it.station_name || pw.station_focus || null,
                it.bom_id || null,
                normPriority,
                Number(it.priority_score || 55),
                it.priority_reason || null,
                Number(it.downstream_process_count || 1),
                Number(it.total_process_count || 1),
                Number(it.float_hours || 0),
                0,
                it.is_critical_path ? 1 : 0,
                Number(it.process_allocation_fraction || 1),
                itemNeedDate,
                it.preferred_supplier_id || null,
                it.preferred_supplier_name || null,
                it.source_pr_id || null,
                it.source_pr_number || null,
                it.source_pr_item_id || null,
                it.lot_split_label || "Wave Allocation",
                Math.max(1, Number(it.moq || 1)),
                Number(it.net_required_qty ?? allocQty),
                Math.max(0, Number(it.moq_surplus_qty || 0)),
                clampedDeliveryDate,
                Number(it.delay_gap_days ?? itemSched.delay_gap_days),
                it.is_expedite_required ?? itemSched.is_expedite_required ? 1 : 0,
                normalizeLotSizingPolicy(it.lot_sizing_policy),
                Number(it.safety_stock_qty || 0),
                Number(it.open_po_credit_qty || 0),
                Number(it.contention_shortfall_qty || 0),
                Number(it.nettable_free_stock_qty || 0),
              );

              if (it.source_pr_item_id) {
                const list =
                  allocationsByPrItemId.get(it.source_pr_item_id) || [];
                list.push({
                  waveId: pw.waveId,
                  waveNumber: pw.waveNumber,
                  arrivalDate: clampedDeliveryDate,
                  planItemId,
                  qty: allocQty,
                  unitPrice,
                  rawItem: {
                    ...it,
                    feasible_delivery_date: clampedDeliveryDate,
                    station_need_date: itemNeedDate,
                    delay_gap_days: Number(it.delay_gap_days ?? itemSched.delay_gap_days),
                    is_expedite_required: Boolean(
                      it.is_expedite_required ?? itemSched.is_expedite_required,
                    ),
                  },
                });
                allocationsByPrItemId.set(it.source_pr_item_id, list);
              }
            }
          }

          // Split & Lock underlying pr_items if sourced from an existing PR
          let detectedMasterPrId: string | null = existingActivePlan?.master_pr_id || null;
          let detectedMasterPrNumber: string | null = existingActivePlan?.master_pr_number || null;

          for (const [origPriId, allocs] of allocationsByPrItemId.entries()) {
            const origPri = db
              .prepare(
                "SELECT * FROM pr_items WHERE id = ? AND po_id IS NULL AND plan_id IS NULL",
              )
              .get(origPriId) as any;

            if (!origPri || allocs.length === 0) continue;

            if (!detectedMasterPrId && origPri.pr_id) {
              const parentPrObj = db
                .prepare("SELECT id, pr_number FROM purchase_requests WHERE id = ?")
                .get(origPri.pr_id) as any;
              if (parentPrObj) {
                detectedMasterPrId = parentPrObj.id;
                detectedMasterPrNumber = parentPrObj.pr_number;
              }
            }

            const origQty = Number(origPri.qty || 0);
            const totalAllocatedQty = allocs.reduce((s, a) => s + a.qty, 0);

            const firstAlloc = allocs[0];
            db.prepare(
              `UPDATE pr_items
               SET qty = ?,
                   unit_price = ?,
                   expected_delivery_date = ?,
                   feasible_delivery_date = ?,
                   target_need_date = ?,
                   delay_gap_days = ?,
                   is_expedite_required = ?,
                   lot_sizing_policy = ?,
                   plan_id = ?,
                   plan_wave_id = ?,
                   wave_number = ?,
                   station_focus = ?,
                   lot_split_label = ?,
                   preferred_supplier_id = ?,
                   preferred_supplier_name = ?,
                   original_baseline_qty = COALESCE(original_baseline_qty, ?),
                   parent_pr_item_id = COALESCE(parent_pr_item_id, id)
               WHERE id = ?`,
            ).run(
              firstAlloc.qty,
              firstAlloc.unitPrice,
              firstAlloc.arrivalDate,
              firstAlloc.arrivalDate,
              firstAlloc.rawItem?.station_need_date || firstAlloc.arrivalDate,
              Number(firstAlloc.rawItem?.delay_gap_days || 0),
              firstAlloc.rawItem?.is_expedite_required ? 1 : 0,
              normalizeLotSizingPolicy(firstAlloc.rawItem?.lot_sizing_policy),
              planId,
              firstAlloc.waveId,
              firstAlloc.waveNumber,
              firstAlloc.rawItem?.station_name || `Wave ${firstAlloc.waveNumber}`,
              firstAlloc.rawItem?.lot_split_label || `Wave ${firstAlloc.waveNumber}`,
              firstAlloc.rawItem?.preferred_supplier_id || null,
              firstAlloc.rawItem?.preferred_supplier_name || null,
              origQty,
              origPri.id,
            );

            for (let i = 1; i < allocs.length; i++) {
              const nextAlloc = allocs[i];
              const splitPriId =
                "PRI-" + Math.random().toString(36).substring(2, 10);
              db.prepare(
                `INSERT INTO pr_items (
                   id, pr_id, item_id, dimension, spec, qty, unit_price,
                   expected_delivery_date, feasible_delivery_date, target_need_date,
                   delay_gap_days, is_expedite_required, lot_sizing_policy,
                   plan_id, plan_wave_id, parent_pr_item_id,
                   wave_number, station_focus, lot_split_label,
                   preferred_supplier_id, preferred_supplier_name, original_baseline_qty
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              ).run(
                splitPriId,
                origPri.pr_id,
                origPri.item_id,
                origPri.dimension || "",
                origPri.spec || "",
                nextAlloc.qty,
                nextAlloc.unitPrice,
                nextAlloc.arrivalDate,
                nextAlloc.arrivalDate,
                nextAlloc.rawItem?.station_need_date || nextAlloc.arrivalDate,
                Number(nextAlloc.rawItem?.delay_gap_days || 0),
                nextAlloc.rawItem?.is_expedite_required ? 1 : 0,
                normalizeLotSizingPolicy(nextAlloc.rawItem?.lot_sizing_policy),
                planId,
                nextAlloc.waveId,
                origPri.parent_pr_item_id || origPri.id,
                nextAlloc.waveNumber,
                nextAlloc.rawItem?.station_name || `Wave ${nextAlloc.waveNumber}`,
                nextAlloc.rawItem?.lot_split_label || `Wave ${nextAlloc.waveNumber}`,
                nextAlloc.rawItem?.preferred_supplier_id || null,
                nextAlloc.rawItem?.preferred_supplier_name || null,
                origQty,
              );

              db.prepare(
                "UPDATE procurement_plan_items SET source_pr_item_id = ? WHERE id = ?",
              ).run(splitPriId, nextAlloc.planItemId);
            }

            const remainder = Number((origQty - totalAllocatedQty).toFixed(4));
            if (remainder > 0.001) {
              const remPriId =
                "PRI-" + Math.random().toString(36).substring(2, 10);
              db.prepare(
                `INSERT INTO pr_items (
                   id, pr_id, item_id, dimension, spec, qty, unit_price,
                   expected_delivery_date, plan_id, plan_wave_id, parent_pr_item_id, original_baseline_qty
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
              ).run(
                remPriId,
                origPri.pr_id,
                origPri.item_id,
                origPri.dimension || "",
                origPri.spec || "",
                remainder,
                origPri.unit_price || firstAlloc.unitPrice,
                origPri.expected_delivery_date,
                origPri.parent_pr_item_id || origPri.id,
                origQty,
              );
            }
          }

          if (detectedMasterPrId) {
            db.prepare(
              "UPDATE procurement_plans SET master_pr_id = ?, master_pr_number = ? WHERE id = ?",
            ).run(detectedMasterPrId, detectedMasterPrNumber, planId);
          }

          // Automatically push all waves into the consolidated Master Project PR in Requisition Queue (status = 'DRAFTED', category = 'PROJECT')
          for (const pw of preparedWaves) {
            const syncRes = pushWaveToDesignRequestPr(planId, pw.waveId, username);
            syncedMasterPrId = syncRes.pr_id;
            syncedMasterPrNumber = syncRes.pr_number;
          }

          if (syncedMasterPrId) {
            db.prepare(
              `UPDATE purchase_requests
               SET status = 'DRAFTED',
                   category = 'PROJECT',
                   department = 'PROCUREMENT',
                   revision_note = NULL
               WHERE id = ? AND status NOT IN ('ORDERED', 'RECEIVED', 'PARTIAL', 'PO_ISSUED')`,
            ).run(syncedMasterPrId);

            db.prepare(
              `UPDATE procurement_plans
               SET status = 'PR_CREATED',
                   master_pr_id = ?,
                   master_pr_number = ?,
                   revision_note = NULL,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
            ).run(syncedMasterPrId, syncedMasterPrNumber, planId);
          }
        });

        tx();

        outboxService.enqueue(
          db,
          "PROCUREMENT_PLANS",
          planId,
          "CREATE",
          {
            id: planId,
            plan_code: planCode,
            project_id,
            plan_name:
              plan_name ||
              `Manufacturing Wave Plan — ${project_name || project_id}`,
            total_waves: waves.length,
            total_lot_qty: totalLotQty,
            total_estimated_budget: totalBudget,
            master_pr_id: syncedMasterPrId,
            master_pr_number: syncedMasterPrNumber,
            created_at: new Date().toISOString(),
          },
          "BOTH",
        );

        logAudit(
          username,
          "SUBMIT_PROCUREMENT_STRATEGY",
          "PROCUREMENT_PLAN",
          planId,
          `Submitted Manufacturing Procurement Strategy ${planCode} for project ${project_name || project_id} (${waves.length} waves) and routed Master PR ${syncedMasterPrNumber || ""} to Requisition Queue`,
        );

        res.json({
          success: true,
          id: planId,
          plan_code: planCode,
          schedule_version_id: resolvedScheduleVersionId,
          input_hash: currentInputHash,
          master_pr_id: syncedMasterPrId,
          master_pr_number: syncedMasterPrNumber,
          message: `Strategy ${planCode} submitted! Consolidated Master PR ${syncedMasterPrNumber || ""} is now in Requisition Queue (/requests) awaiting Manager review.`,
        });
      } catch (error: any) {
        console.error("Failed to create procurement plan:", error);
        res.status(500).json({
          error: error.message || "Failed to save Procurement Plan",
        });
      }
    },
  );

  // 5a. Update Supplier Assignment on a Saved Plan Item
  purchasingRouter.patch(
    "/api/purchasing/procurement-plans/:planId/items/:itemId/supplier",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, itemId } = req.params;
        const { supplier_id } = req.body || {};

        const planItem = db
          .prepare(
            "SELECT * FROM procurement_plan_items WHERE id = ? AND plan_id = ?",
          )
          .get(itemId, planId) as any;
        if (!planItem) {
          return res.status(404).json({ error: "Plan item not found" });
        }

        const supRow = supplier_id
          ? (db
              .prepare("SELECT id, name, lead_time_days FROM suppliers WHERE id = ?")
              .get(supplier_id) as any)
          : null;

        const catalogPriceRow =
          supplier_id && planItem.item_id
            ? (db
                .prepare(
                  "SELECT unit_price, lead_time_days, moq FROM item_supplier_prices WHERE item_id = ? AND supplier_id = ?",
                )
                .get(planItem.item_id, supplier_id) as
                | { unit_price?: number; lead_time_days?: number; moq?: number }
                | undefined)
            : undefined;

        const itemMasterRow = planItem.item_id
          ? (db
              .prepare("SELECT lead_time_days, moq FROM items WHERE id = ?")
              .get(planItem.item_id) as { lead_time_days?: number; moq?: number } | undefined)
          : undefined;

        const nextUnitPrice =
          catalogPriceRow?.unit_price !== undefined && Number(catalogPriceRow.unit_price) > 0
            ? Number(catalogPriceRow.unit_price)
            : Number(planItem.unit_price || 0);
        const nextLeadTime = resolveEffectiveLeadTimeDays(
          catalogPriceRow?.lead_time_days ?? supRow?.lead_time_days,
          itemMasterRow?.lead_time_days ?? planItem.lead_time_days,
          4,
        );
        const nextMoq = Math.max(
          1,
          Number(catalogPriceRow?.moq) || Number(itemMasterRow?.moq) || Number(planItem.moq) || 1,
        );
        const nextSubtotal =
          Number(planItem.allocated_wave_qty || 0) * nextUnitPrice;

        let recalculatedWaveOrderDate: string | null = null;

        db.transaction(() => {
          db.prepare(
            `UPDATE procurement_plan_items
             SET preferred_supplier_id = ?,
                 preferred_supplier_name = ?,
                 unit_price = ?,
                 subtotal_cost = ?,
                 lead_time_days = ?,
                 moq = ?
             WHERE id = ?`,
          ).run(
            supRow?.id || null,
            supRow?.name || null,
            nextUnitPrice,
            nextSubtotal,
            nextLeadTime,
            nextMoq,
            itemId,
          );

          if (planItem.source_pr_item_id) {
            db.prepare("UPDATE pr_items SET unit_price = ? WHERE id = ?").run(
              nextUnitPrice,
              planItem.source_pr_item_id,
            );
          }

          const waveStats = db
            .prepare(
              "SELECT COALESCE(SUM(subtotal_cost), 0) as total, COALESCE(MAX(lead_time_days), 4) as max_lt FROM procurement_plan_items WHERE wave_id = ?",
            )
            .get(planItem.wave_id) as { total: number; max_lt: number };

          const waveRow = db
            .prepare("SELECT target_arrival_date, status FROM procurement_plan_waves WHERE id = ?")
            .get(planItem.wave_id) as { target_arrival_date: string; status: string } | undefined;

          if (waveRow && waveRow.target_arrival_date && !["PO_ISSUED", "GRN_RECEIVED"].includes(waveRow.status)) {
            recalculatedWaveOrderDate = addWorkingDaysIso(
              waveRow.target_arrival_date,
              -Math.max(1, Number(waveStats.max_lt || 4)),
            );
            db.prepare(
              "UPDATE procurement_plan_waves SET estimated_cost = ?, target_order_date = ? WHERE id = ?",
            ).run(waveStats.total, recalculatedWaveOrderDate, planItem.wave_id);
          } else {
            db.prepare(
              "UPDATE procurement_plan_waves SET estimated_cost = ? WHERE id = ?",
            ).run(waveStats.total, planItem.wave_id);
          }
        })();

        res.json({
          success: true,
          preferred_supplier_id: supRow?.id || null,
          preferred_supplier_name: supRow?.name || null,
          unit_price: nextUnitPrice,
          subtotal_cost: nextSubtotal,
          lead_time_days: nextLeadTime,
          moq: nextMoq,
          recalculated_wave_order_date: recalculatedWaveOrderDate,
        });
      } catch (error: any) {
        console.error("Failed to update plan item supplier:", error);
        res.status(500).json({ error: "Failed to update supplier assignment" });
      }
    },
  );

  // 5b. Update Manufacturing Priority Tier on a Saved Plan Item (Manual Override)
  purchasingRouter.patch(
    "/api/purchasing/procurement-plans/:planId/items/:itemId/priority",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, itemId } = req.params;
        const { priority_tier } = req.body || {};

        const planItem = db
          .prepare(
            "SELECT * FROM procurement_plan_items WHERE id = ? AND plan_id = ?",
          )
          .get(itemId, planId) as any;
        if (!planItem) {
          return res.status(404).json({ error: "Plan item not found" });
        }

        const nextPriority = normalizePriorityTier(priority_tier);

        db.transaction(() => {
          db.prepare(
            `UPDATE procurement_plan_items
             SET priority_tier = ?,
                 is_priority_manual_override = 1
             WHERE id = ?`,
          ).run(nextPriority, itemId);

          const waveItems = db
            .prepare(
              "SELECT priority_tier FROM procurement_plan_items WHERE wave_id = ?",
            )
            .all(planItem.wave_id) as { priority_tier: string }[];

          const crit = waveItems.filter(
            (x) => normalizePriorityTier(x.priority_tier) === "CRITICAL_MAIN",
          ).length;
          const core = waveItems.filter(
            (x) => normalizePriorityTier(x.priority_tier) === "CORE_PROCESS",
          ).length;
          const supp = waveItems.filter(
            (x) => normalizePriorityTier(x.priority_tier) === "SUPPORTING",
          ).length;

          const focus: ManufacturingPriorityTier =
            crit > 0 ? "CRITICAL_MAIN" : core > 0 ? "CORE_PROCESS" : "SUPPORTING";

          db.prepare(
            `UPDATE procurement_plan_waves
             SET priority_focus = ?,
                 critical_items_count = ?,
                 core_items_count = ?,
                 supporting_items_count = ?
             WHERE id = ?`,
          ).run(focus, crit, core, supp, planItem.wave_id);
        })();

        res.json({
          success: true,
          priority_tier: nextPriority,
          is_priority_manual_override: true,
        });
      } catch (error: any) {
        console.error("Failed to update plan item priority:", error);
        res.status(500).json({ error: "Failed to update item priority" });
      }
    },
  );

  // 5c. Push a Single Wave into the Master Project PR (Drafted for Manager Authorization)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/push-to-pr",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "PPIC Planner";

        const result = db.transaction(() =>
          pushWaveToDesignRequestPr(planId, waveId, username),
        )();

        logAudit(
          username,
          "PUSH_WAVE_TO_PR",
          "PROCUREMENT_PLAN",
          planId,
          `Synced Wave ${result.wave_number} into Master PR ${result.pr_number} (Status: DRAFTED for Manager Authorization · Delivery: ${result.expected_delivery_date})`,
        );

        res.json({
          success: true,
          ...result,
          message: `Wave ${result.wave_number} synced to Master PR (${result.pr_number}) as DRAFTED. Ready for Manager Authorization.`,
        });
      } catch (error: any) {
        console.error("Failed to push wave to Master PR:", error);
        res.status(500).json({
          error: error.message || "Failed to push wave to Master PR",
        });
      }
    },
  );

  // 5d. Push All Waves in a Plan into the Single Master Project PR (Drafted for Manager Authorization)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/push-all-to-pr",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "PPIC Planner";

        const waves = db
          .prepare(
            "SELECT id, wave_number FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC",
          )
          .all(planId) as { id: string; wave_number: number }[];

        if (waves.length === 0) {
          return res.status(400).json({ error: "No waves found in this plan" });
        }

        const results = db.transaction(() =>
          waves.map((w) => pushWaveToDesignRequestPr(planId, w.id, username)),
        )();

        const masterPrNum = results[0]?.pr_number || "PR";

        logAudit(
          username,
          "PUSH_ALL_WAVES_TO_PR",
          "PROCUREMENT_PLAN",
          planId,
          `Consolidated all ${results.length} wave(s) into Master Draft PR ${masterPrNum} for Manager Authorization`,
        );

        res.json({
          success: true,
          synced_waves: results,
          master_pr_number: masterPrNum,
          message: `All ${results.length} wave(s) consolidated into Master Draft PR (${masterPrNum}). Pending Manager Authorization.`,
        });
      } catch (error: any) {
        console.error("Failed to push all waves to Master PR:", error);
        res.status(500).json({
          error: error.message || "Failed to sync plan waves to Master PR",
        });
      }
    },
  );

  // 5e. Authorize Master Project PR (Manager / FC / Executive Approval Gate)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/authorize-master-pr",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Manager";

        const actorRole = String((req as any).userRole || (req.headers["x-user-role"] as string) || "").toUpperCase();
        const actorLevel = String((req as any).userLevel || (req.headers["x-user-level"] as string) || "").toUpperCase();
        const isAuthorizedRole =
          ["ADMIN", "SUPERADMIN", "SUPER_ADMIN", "DIRECTOR", "BOD", "FC", "FINANCIAL_CONTROLLER"].includes(actorRole) ||
          actorLevel === "MANAGER" ||
          actorRole.includes("MANAGER") ||
          actorRole.includes("HEAD") ||
          actorRole.includes("LEAD");
        if (!isAuthorizedRole) {
          return res.status(403).json({
            error: "Access denied. Only Manager, Head, FC, BOD, or Admin can authorize a Master PR.",
          });
        }

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement Plan not found" });
        }

        const waves = db
          .prepare(
            "SELECT id, wave_number, station_focus, target_arrival_date, status FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC",
          )
          .all(planId) as any[];

        // Strict 100% BOM/PR Reconciliation Gate before Master PR Authorization
        const planItemsAll = db
          .prepare("SELECT * FROM procurement_plan_items WHERE plan_id = ? ORDER BY wave_number ASC")
          .all(planId) as any[];
        const wavesWithItems = waves.map((w) => ({
          ...w,
          items: planItemsAll.filter((it) => it.wave_id === w.id),
        }));
        const authReconcile = evaluateProcurementReconciliation(wavesWithItems);
        if (!authReconcile.isFullyReconciled) {
          const firstBad = authReconcile.unbalancedRows[0];
          return res.status(400).json({
            error: `Cannot authorize Master PR: ${authReconcile.unbalancedCount} item(s) fail 100% BOM/PR reconciliation (e.g., ${firstBad.item_code}: ${firstBad.balance_reason}). Rebalance quantities first.`,
            reconciliation_failed: true,
            unbalanced_items: authReconcile.unbalancedRows,
          });
        }

        const result = db.transaction(() => {
          // Ensure all waves are synced to the Single Master PR first
          const synced = waves.map((w) =>
            pushWaveToDesignRequestPr(planId, w.id, username),
          );
          const masterPrId = synced[0]?.pr_id || plan.master_pr_id;
          const masterPrNumber = synced[0]?.pr_number || plan.master_pr_number;

          if (!masterPrId) {
            throw new Error("Master PR could not be resolved for authorization");
          }

          db.prepare(
            `UPDATE purchase_requests
             SET status = 'AUTHORIZED'
             WHERE id = ?`,
          ).run(masterPrId);

          db.prepare(
            `UPDATE procurement_plan_waves
             SET status = CASE WHEN status IN ('PO_DRAFTED', 'PO_ISSUED', 'GRN_PARTIAL', 'GRN_RECEIVED') THEN status ELSE 'PR_AUTHORIZED' END
             WHERE plan_id = ?`,
          ).run(planId);

          for (const w of waves) {
            reconcileWaveAndPlanLifecycleByWaveId(w.id);
          }

          return {
            master_pr_id: masterPrId,
            master_pr_number: masterPrNumber,
            waves_count: waves.length,
          };
        })();

        logAudit(
          username,
          "AUTHORIZE_MASTER_PR",
          "PROCUREMENT_PLAN",
          planId,
          `Authorized Master Project PR ${result.master_pr_number} (${result.waves_count} wave schedule splits unlocked for PO execution)`,
        );

        res.json({
          success: true,
          ...result,
          message: `Master PR ${result.master_pr_number} AUTHORIZED (${result.waves_count} wave schedule splits ready for PO execution).`,
        });
      } catch (error: any) {
        console.error("Failed to authorize Master PR:", error);
        res.status(500).json({
          error: error.message || "Failed to authorize Master PR",
        });
      }
    },
  );

  // 5f. Rebalance Wave Split Quantities to Match Initial Baseline BOM/PR Requirement
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/rebalance-quantities",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "PPIC Planner";

        const planItems = db
          .prepare(
            "SELECT * FROM procurement_plan_items WHERE plan_id = ? ORDER BY wave_number ASC",
          )
          .all(planId) as any[];

        if (planItems.length === 0) {
          return res.status(400).json({ error: "No items found in this plan" });
        }

        const byItemKey = new Map<string, any[]>();
        for (const it of planItems) {
          const key = String(it.item_code || it.item_id);
          const list = byItemKey.get(key) || [];
          list.push(it);
          byItemKey.set(key, list);
        }

        db.transaction(() => {
          for (const [, rows] of byItemKey.entries()) {
            const baselineQty = Math.max(
              0.01,
              ...rows.map((r) => Number(r.total_project_qty || 0)),
            );
            const currentSum = rows.reduce(
              (s, r) => s + Number(r.allocated_wave_qty || 0),
              0,
            );
            if (Math.abs(currentSum - baselineQty) <= 0.001) continue;

            let runningSum = 0;
            rows.forEach((r, idx) => {
              let nextQty = 0;
              if (idx === rows.length - 1) {
                nextQty = Math.max(
                  0.01,
                  Number((baselineQty - runningSum).toFixed(2)),
                );
              } else {
                const ratio =
                  currentSum > 0
                    ? Number(r.allocated_wave_qty || 0) / currentSum
                    : 1 / rows.length;
                nextQty = Math.max(
                  0.01,
                  Number((baselineQty * ratio).toFixed(2)),
                );
                runningSum += nextQty;
              }
              const unitPrice = Number(r.unit_price || 0);
              const nextSubtotal = Math.round(nextQty * unitPrice);

              db.prepare(
                `UPDATE procurement_plan_items
                 SET allocated_wave_qty = ?,
                     subtotal_cost = ?,
                     total_project_qty = ?
                 WHERE id = ?`,
              ).run(nextQty, nextSubtotal, baselineQty, r.id);

              if (
                r.source_pr_item_id &&
                !String(r.source_pr_item_id).startsWith("BOM-MRP-")
              ) {
                db.prepare(
                  "UPDATE pr_items SET qty = ?, original_baseline_qty = ? WHERE id = ?",
                ).run(nextQty, baselineQty, r.source_pr_item_id);
              }
            });
          }

          // Recompute wave & plan totals
          const waves = db
            .prepare("SELECT id FROM procurement_plan_waves WHERE plan_id = ?")
            .all(planId) as { id: string }[];

          let totalLot = 0;
          let totalBudget = 0;

          for (const w of waves) {
            const wItems = db
              .prepare(
                "SELECT allocated_wave_qty, subtotal_cost FROM procurement_plan_items WHERE wave_id = ?",
              )
              .all(w.id) as { allocated_wave_qty: number; subtotal_cost: number }[];
            const wQty = wItems.reduce(
              (s, i) => s + Number(i.allocated_wave_qty || 0),
              0,
            );
            const wCost = wItems.reduce(
              (s, i) => s + Number(i.subtotal_cost || 0),
              0,
            );
            totalLot += wQty;
            totalBudget += wCost;

            db.prepare(
              "UPDATE procurement_plan_waves SET total_qty_units = ?, estimated_cost = ? WHERE id = ?",
            ).run(wQty, wCost, w.id);
          }

          db.prepare(
            "UPDATE procurement_plans SET total_lot_qty = ?, total_estimated_budget = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(totalLot, totalBudget, planId);
        })();

        logAudit(
          username,
          "REBALANCE_PROCUREMENT_PLAN_QTY",
          "PROCUREMENT_PLAN",
          planId,
          "Rebalanced wave split quantities to match initial baseline BOM/PR requirements",
        );

        res.json({
          success: true,
          message:
            "All wave split quantities rebalanced to 100% match initial BOM/PR baseline requirements.",
        });
      } catch (error: any) {
        console.error("Failed to rebalance plan quantities:", error);
        res.status(500).json({
          error: error.message || "Failed to rebalance plan quantities",
        });
      }
    },
  );

  // 5g2. Lock or Unlock Procurement Plan Schedule (Auto Optimizer vs Manual Override)
  purchasingRouter.patch(
    "/api/purchasing/procurement-plans/:planId/schedule-lock",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const { locked, reason } = req.body || {};
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        const plan = db
          .prepare("SELECT id, plan_code FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement plan not found." });
        }

        const isLock = Boolean(locked);
        db.prepare(
          `UPDATE procurement_plans
           SET schedule_source = ?,
               schedule_locked_by = ?,
               schedule_locked_at = ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
        ).run(
          isLock ? "MANUAL_LOCKED" : "AUTO_OPTIMIZER",
          isLock ? username : null,
          isLock ? new Date().toISOString() : null,
          planId,
        );

        logAudit(
          username,
          isLock ? "LOCK_PLAN_SCHEDULE" : "UNLOCK_PLAN_SCHEDULE",
          "PROCUREMENT_PLAN",
          planId,
          reason
            ? `${isLock ? "Locked" : "Unlocked"} schedule: ${reason}`
            : `${isLock ? "Locked manual" : "Restored auto-optimizer"} wave schedule`,
        );

        res.json({
          ok: true,
          schedule_source: isLock ? "MANUAL_LOCKED" : "AUTO_OPTIMIZER",
          schedule_locked_by: isLock ? username : null,
          schedule_locked_at: isLock ? new Date().toISOString() : null,
        });
      } catch (error: any) {
        console.error("Failed to toggle plan schedule lock:", error);
        res.status(500).json({
          error: error.message || "Failed to toggle schedule lock",
        });
      }
    },
  );

  // 5h. Request Revision on a Procurement Plan & Return Master PR to REVISION
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/request-revision",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const { revision_note } = req.body || {};
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Manager";

        const noteText = String(revision_note || "").trim();
        if (!noteText) {
          return res.status(400).json({
            error: "Revision note is required when returning a strategy for revision.",
          });
        }

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement Plan not found" });
        }

        db.transaction(() => {
          db.prepare(
            `UPDATE procurement_plans
             SET status = 'REVISION',
                 revision_note = ?,
                 revised_by = ?,
                 revised_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          ).run(noteText, username, planId);

          db.prepare(
            `UPDATE procurement_plan_waves
             SET status = 'REVISION'
             WHERE plan_id = ? AND status NOT IN ('PO_ISSUED', 'ORDERED', 'RECEIVED', 'COMPLETED')`,
          ).run(planId);

          if (plan.master_pr_id) {
            db.prepare(
              `UPDATE purchase_requests
               SET status = 'REVISION',
                   revision_note = ?
               WHERE id = ?`,
            ).run(noteText, plan.master_pr_id);
          }
        })();

        logAudit(
          username,
          "REVISE_PROCUREMENT_PLAN",
          "PROCUREMENT_PLAN",
          planId,
          `Returned Procurement Strategy ${plan.plan_code} for revision: ${noteText}`,
        );

        res.json({
          success: true,
          status: "REVISION",
          revision_note: noteText,
          message: `Strategy ${plan.plan_code} and Master PR ${plan.master_pr_number || ""} returned for revision.`,
        });
      } catch (error: any) {
        console.error("Failed to request revision on procurement plan:", error);
        res.status(500).json({
          error: error.message || "Failed to request revision on procurement plan",
        });
      }
    },
  );

  // 5i-handoff-1. Non-fabricating PPIC Handoff: Request QC Review for Completed WOT Lot
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/request-qc-review",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "PPIC";

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        const wave = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
          )
          .get(waveId, planId) as any;

        if (!plan || !wave) {
          return res
            .status(404)
            .json({ error: "Procurement Plan or Wave not found" });
        }

        const wotStates = getShippableWotsForProject(plan.project_id);
        db.prepare(
          `UPDATE procurement_plan_waves
           SET fg_delivery_status = CASE
             WHEN COALESCE(fgr_id, '') != '' THEN fg_delivery_status
             ELSE 'QC_REVIEW_REQUESTED'
           END
           WHERE id = ?`,
        ).run(waveId);

        logAudit(
          username,
          "REQUEST_QC_REVIEW",
          "PROCUREMENT_PLAN_WAVE",
          waveId,
          `PPIC requested QC inspection & FG release review for Wave #${wave.wave_number} (${plan.project_id}).`,
        );

        res.json({
          success: true,
          fg_delivery_status: wave.fgr_id ? wave.fg_delivery_status : "QC_REVIEW_REQUESTED",
          shippable_wots: wotStates,
          message: `QC Review requested for Wave #${wave.wave_number}. QC/Warehouse will release verified WOT lots to Finished Goods.`,
        });
      } catch (error: any) {
        if (error instanceof DeliveryArError) {
          return res.status(error.status).json({
            code: error.code,
            error: error.message,
            details: error.details,
          });
        }
        res.status(500).json({
          error: error.message || "Failed to request QC Review",
        });
      }
    },
  );

  // 5i-handoff-2. Non-fabricating PPIC Handoff: Request Shipment to Sales Deliveries
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/request-shipment",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "PPIC";

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        const wave = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
          )
          .get(waveId, planId) as any;

        if (!plan || !wave) {
          return res
            .status(404)
            .json({ error: "Procurement Plan or Wave not found" });
        }

        const wotStates = getShippableWotsForProject(plan.project_id);
        const shippableWots = wotStates.filter((w) => w.shippable);
        if (shippableWots.length === 0 && !wave.fgr_id) {
          return res.status(409).json({
            code: "WOT_NOT_FG_RELEASED",
            error: `Wave #${wave.wave_number} has no QC-released Finished Goods WOTs ready for shipment yet.`,
            shippable_wots: wotStates,
          });
        }

        db.prepare(
          `UPDATE procurement_plan_waves
           SET fg_delivery_status = CASE
             WHEN COALESCE(linked_dn_id, '') != '' THEN fg_delivery_status
             ELSE 'SHIPMENT_REQUESTED'
           END
           WHERE id = ?`,
        ).run(waveId);

        logAudit(
          username,
          "REQUEST_SHIPMENT_HANDOFF",
          "PROCUREMENT_PLAN_WAVE",
          waveId,
          `PPIC requested Sales/Warehouse shipment manifest for Wave #${wave.wave_number} (${shippableWots.length} shippable WOT(s)).`,
        );

        res.json({
          success: true,
          fg_delivery_status: wave.linked_dn_id ? wave.fg_delivery_status : "SHIPMENT_REQUESTED",
          shippable_wots: wotStates,
          message: `Shipment handoff sent to Sales & Warehouse for Wave #${wave.wave_number}. Issue the Delivery Manifest from Sales Deliveries -> Ready WOTs.`,
        });
      } catch (error: any) {
        if (error instanceof DeliveryArError) {
          return res.status(error.status).json({
            code: error.code,
            error: error.message,
            details: error.details,
          });
        }
        res.status(500).json({
          error: error.message || "Failed to request Shipment handoff",
        });
      }
    },
  );

  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/release-wot-fg",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const { wot_id, item_id, target_warehouse, notes } = req.body || {};
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "QC-Inspector";

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        const wave = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
          )
          .get(waveId, planId) as any;

        if (!plan || !wave) {
          return res
            .status(404)
            .json({ error: "Procurement Plan or Wave not found" });
        }

        if (wave.fgr_id) {
          return res.json({
            success: true,
            fgr_id: wave.fgr_id,
            fgr_number: wave.fgr_number,
            message: `Finished Goods batch ${wave.fgr_number} is already released for Wave #${wave.wave_number}.`,
          });
        }

        const wotStates = getShippableWotsForProject(plan.project_id);
        const targetWot = wot_id
          ? wotStates.find((w) => w.wot_id === wot_id)
          : wotStates.find((w) => w.promise_status === "READY_FOR_FG_RELEASE") ||
            wotStates.find((w) => w.promise_status === "FG_RELEASED_READY_TO_SHIP");

        if (!targetWot) {
          const blockedSample = wotStates.find((w) => w.block_reason);
          return res.status(409).json({
            code: "WOT_NOT_READY_FOR_FG_RELEASE",
            error: blockedSample?.block_reason
              ? `Cannot release Wave #${wave.wave_number} to FG: ${blockedSample.block_reason}`
              : `No completed, QC-cleared Work Order Ticket found for project '${plan.project_id}'. Complete final BOP execution and QC clearance first.`,
            wots: wotStates,
          });
        }

        const releaseRes = releaseFinishedWotToFg({
          project_id: plan.project_id,
          wot_id: targetWot.wot_id,
          item_id,
          target_warehouse: target_warehouse || "WAREHOUSE_FG_1",
          actor: username,
          notes:
            notes ||
            `Verified WOT FG Release for Wave #${wave.wave_number} (${targetWot.wot_number})`,
        });

        db.prepare(
          `UPDATE procurement_plan_waves
           SET fgr_id = ?,
               fgr_number = ?,
               target_fg_lot_qty = ?,
               fg_delivery_status = 'FG_READY'
           WHERE id = ?`,
        ).run(
          releaseRes.fgr_id,
          releaseRes.fgr_number,
          releaseRes.released_qty,
          waveId,
        );

        logAudit(
          username,
          "RELEASE_WOT_PARTIAL_FG",
          "FINISH_GOOD_RECORD",
          releaseRes.fgr_id,
          `Released verified WOT ${targetWot.wot_number} to Finished Goods ${releaseRes.fgr_number} (${releaseRes.released_qty} ${releaseRes.uom || "PCS"})`,
        );

        res.json({
          success: true,
          release_id: releaseRes.release_id,
          fgr_id: releaseRes.fgr_id,
          fgr_number: releaseRes.fgr_number,
          wot_id: targetWot.wot_id,
          fg_qty: releaseRes.released_qty,
          message: `Verified WOT ${targetWot.wot_number} passed Final QC & released to FG Warehouse as ${releaseRes.fgr_number}.`,
        });
      } catch (error: any) {
        if (error instanceof DeliveryArError) {
          return res.status(error.status).json({
            code: error.code,
            error: error.message,
            details: error.details,
          });
        }
        console.error("Failed to release WOT FG:", error);
        res.status(500).json({
          error: error.message || "Failed to release WOT Lot to Finished Goods",
        });
      }
    },
  );

  // 5k. Issue Partial Delivery Manifest Reservation (Draft DO) for a Wave's Verified FG WOTs
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/create-partial-do",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const { police_number, driver_name, remarks, wot_ids } = req.body || {};
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Logistics";

        const plan = db
          .prepare(
            `SELECT p.*,
                    prj.name as project_title,
                    prj.quotation_id as project_quotation_id,
                    COALESCE(q.customer_id, c.id) as customer_id
             FROM procurement_plans p
             LEFT JOIN projects prj ON p.project_id = prj.id
             LEFT JOIN quotations q ON prj.quotation_id = q.id
             LEFT JOIN customers c ON (q.customer_id = c.id OR LOWER(TRIM(c.name)) = LOWER(TRIM(prj.customer)))
             WHERE p.id = ?
             LIMIT 1`,
          )
          .get(planId) as any;
        const wave = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
          )
          .get(waveId, planId) as any;

        if (!plan || !wave) {
          return res
            .status(404)
            .json({ error: "Procurement Plan or Wave not found" });
        }

        if (wave.linked_dn_id) {
          return res.json({
            success: true,
            dn_id: wave.linked_dn_id,
            dn_number: wave.linked_dn_number,
            message: `Delivery Manifest ${wave.linked_dn_number} is already linked to Wave #${wave.wave_number}.`,
          });
        }

        if (!plan.customer_id || plan.customer_id === "CUST-DEFAULT") {
          return res.status(400).json({
            code: "CUSTOMER_REQUIRED",
            error: "Cannot create Delivery Manifest: project/quotation has no valid registered customer (CUST-DEFAULT placeholder is prohibited).",
          });
        }

        const wotStates = getShippableWotsForProject(plan.project_id);
        const shippableWots = Array.isArray(wot_ids) && wot_ids.length > 0
          ? wotStates.filter((w) => wot_ids.includes(w.wot_id) && w.shippable)
          : wave.fgr_id
            ? wotStates.filter(
                (w) =>
                  w.shippable &&
                  (w.fgr_number === wave.fgr_number ||
                    db
                      .prepare("SELECT 1 FROM fg_wot_releases WHERE wot_id = ? AND fgr_id = ?")
                      .get(w.wot_id, wave.fgr_id)),
              )
            : wotStates.filter((w) => w.shippable).slice(0, 1);

        if (shippableWots.length === 0) {
          return res.status(409).json({
            code: "WOT_NOT_FG_RELEASED",
            error: `Cannot reserve Delivery Manifest for Wave #${wave.wave_number}: release a QC-cleared WOT to Finished Goods first (auto-fabrication is disabled).`,
          });
        }

        const lines = shippableWots.map((w) => {
          const rel = db
            .prepare("SELECT item_id, uom, free_qty FROM fg_wot_releases WHERE id = ?")
            .get(w.release_id) as any;
          return {
            wot_id: w.wot_id,
            item_id: rel.item_id,
            qty: Number(rel.free_qty || w.free_fg_qty),
            uom: rel.uom || "PCS",
            fulfillment_mode: "MTO" as const,
            remarks: `Wave #${wave.wave_number} — ${w.wot_number}`,
          };
        });

        const reserved = createAndReserveManifest({
          customer_id: plan.customer_id,
          quotation_id: plan.project_quotation_id || null,
          project_id: plan.project_id,
          police_number: police_number || null,
          driver_name: driver_name || null,
          remarks:
            remarks ||
            `Partial Delivery Manifest for Wave #${wave.wave_number} (${shippableWots.map((w) => w.wot_number).join(", ")})`,
          is_partial: true,
          lines,
          actor: username,
        });

        db.transaction(() => {
          db.prepare(
            `UPDATE delivery_notes
             SET wave_id = ?, wave_number = ?, wot_lot_range = ?, fgr_id = COALESCE(fgr_id, ?)
             WHERE id = ?`,
          ).run(
            waveId,
            wave.wave_number,
            wave.wot_lot_range || `Wave #${wave.wave_number}`,
            wave.fgr_id || null,
            reserved.dn_id,
          );

          db.prepare(
            `UPDATE procurement_plan_waves
             SET linked_dn_id = ?,
                 linked_dn_number = ?,
                 fg_delivery_status = 'MANIFEST_RESERVED'
             WHERE id = ?`,
          ).run(reserved.dn_id, reserved.dn_number, waveId);
        })();

        quarantineLegacyWaveDeliveries();

        logAudit(
          username,
          "CREATE_PARTIAL_DO",
          "DELIVERY_NOTE",
          reserved.dn_id,
          `Reserved Draft Delivery Manifest ${reserved.dn_number} for Wave #${wave.wave_number} (Authorize & Warehouse Dispatch required before billing)`,
        );

        res.json({
          success: true,
          dn_id: reserved.dn_id,
          dn_number: reserved.dn_number,
          status: "DRAFT",
          allocations: reserved.allocations,
          message: `Draft Manifest ${reserved.dn_number} reserved (${shippableWots.length} WOT). Manager Authorization & Warehouse Dispatch required next.`,
        });
      } catch (error: any) {
        if (error instanceof DeliveryArError) {
          return res.status(error.status).json({
            code: error.code,
            error: error.message,
            details: error.details,
          });
        }
        console.error("Failed to create partial DO:", error);
        res.status(500).json({
          error: error.message || "Failed to create Partial Delivery Manifest",
        });
      }
    },
  );

  // 5l. Customer Invoicing from Verified Billing Entitlements (Single or Consolidated Manifests)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/create-partial-invoice",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const { billing_mode, wave_ids, payment_terms, bank_account_id, tax_inclusive, pph_rate } =
          req.body || {};
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Finance";

        const mode: "SINGLE_DO" | "CONSOLIDATED_DO" =
          billing_mode === "CONSOLIDATED_DO" ? "CONSOLIDATED_DO" : "SINGLE_DO";

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ? LIMIT 1")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement Plan not found" });
        }

        const allWaves = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE plan_id = ? ORDER BY wave_number ASC",
          )
          .all(planId) as any[];

        const requestedWaveIds: string[] = Array.isArray(wave_ids) ? wave_ids : [];
        const targetWaves = allWaves.filter((w) =>
          requestedWaveIds.length > 0
            ? requestedWaveIds.includes(w.id)
            : Boolean(w.linked_dn_id && !w.linked_ci_id),
        );

        if (targetWaves.length === 0) {
          return res.status(400).json({
            error:
              "Select at least one dispatched/verified Delivery Manifest wave that has not been invoiced yet.",
          });
        }

        const dnIds = targetWaves.map((w) => w.linked_dn_id).filter(Boolean) as string[];
        if (dnIds.length === 0) {
          return res.status(409).json({
            code: "NO_MANIFEST_LINKED",
            error: "Selected wave(s) have no Delivery Manifest linked yet.",
          });
        }

        // Block legacy unverified DNs automatically
        quarantineLegacyWaveDeliveries();
        const quarantinedDns = db
          .prepare(
            `SELECT id, dn_number FROM delivery_notes
             WHERE id IN (${dnIds.map(() => "?").join(",")}) AND COALESCE(is_legacy_quarantined, 0) = 1`,
          )
          .all(...dnIds) as Array<{ id: string; dn_number: string }>;
        if (quarantinedDns.length > 0) {
          return res.status(409).json({
            code: "LEGACY_QUARANTINED_BLOCKED",
            error: `Cannot invoice quarantined legacy Delivery Note(s): ${quarantinedDns.map((d) => d.dn_number).join(", ")}. Review in Legacy Audit Queue first.`,
          });
        }

        const openEntitlements = db
          .prepare(
            `SELECT id FROM billing_entitlements
             WHERE dn_id IN (${dnIds.map(() => "?").join(",")})
               AND COALESCE(is_locked_by_dispute, 0) = 0
               AND (COALESCE(eligible_qty, 0) - COALESCE(billed_qty, 0)) > 1e-6`,
          )
          .all(...dnIds) as Array<{ id: string }>;

        if (openEntitlements.length === 0) {
          return res.status(409).json({
            code: "NO_OPEN_BILLING_ENTITLEMENTS",
            error:
              "No open billing entitlements available for selected manifest(s). Dispatch the authorized manifest (or record customer POD acceptance if contract is BILL_ON_ACCEPTANCE) before invoicing.",
          });
        }

        const result = postInvoiceFromEntitlements({
          entitlement_ids: openEntitlements.map((e) => e.id),
          payment_terms: payment_terms || "Net 30",
          bank_account_id: bank_account_id || null,
          tax_inclusive,
          pph_rate,
          actor: username,
        });

        db.transaction(() => {
          for (const tw of targetWaves) {
            db.prepare(
              `UPDATE procurement_plan_waves
               SET linked_ci_id = ?,
                   linked_ci_number = ?,
                   fg_delivery_status = 'INVOICED'
               WHERE id = ?`,
            ).run(result.ci_id, result.ci_number, tw.id);
          }
        })();

        logAudit(
          username,
          "CREATE_PARTIAL_INVOICE",
          "COMMERCIAL_INVOICE",
          result.ci_id,
          `Created ${mode} Commercial Invoice ${result.ci_number} (Gross ${result.gross_amount}, DP Deducted ${result.dp_deducted}, Open AR ${result.open_ar_balance})`,
        );

        res.json({
          success: true,
          ci_id: result.ci_id,
          ci_number: result.ci_number,
          billing_mode: mode,
          dpp_amount: result.dpp,
          ppn_amount: result.ppn,
          dp_deducted: result.dp_deducted,
          grand_total: result.net_after_dp,
          open_ar_balance: result.open_ar_balance,
          invoiced_waves: targetWaves.map((w) => w.wave_number),
          message: `${mode === "CONSOLIDATED_DO" ? "Consolidated" : "Entitlement"} Invoice ${result.ci_number} issued.`,
        });
      } catch (error: any) {
        if (error instanceof DeliveryArError) {
          return res.status(error.status).json({
            code: error.code,
            error: error.message,
            details: error.details,
          });
        }
        console.error("Failed to create partial invoice:", error);
        res.status(500).json({
          error: error.message || "Failed to create Customer Invoice",
        });
      }
    },
  );

  // 6. Convert Wave into Multi-Vendor Purchase Orders (Auto-split by Item Vendor)
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:planId/waves/:waveId/execute",
    requireRole(["PURCHASING", "ADMIN", "SUPERADMIN", "FC", "BOD", "DIRECTOR"]),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId, waveId } = req.params;
        const {
          item_supplier_overrides = {},
          fallback_supplier_id,
          urgency = "NORMAL",
          ppn_rate = 12,
          pph_rate = 0,
        } = req.body || {};

        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement Plan not found" });
        }

        const wave = db
          .prepare(
            "SELECT * FROM procurement_plan_waves WHERE id = ? AND plan_id = ?",
          )
          .get(waveId, planId) as any;
        if (!wave) {
          return res.status(404).json({ error: "Wave not found in this plan" });
        }
        if (wave.status !== "PLANNED") {
          return res.status(400).json({
            error: `Wave ${wave.wave_number} has already been converted (${wave.status}).`,
          });
        }

        const waveItems = db
          .prepare(
            "SELECT * FROM procurement_plan_items WHERE wave_id = ? AND plan_id = ?",
          )
          .all(waveId, planId) as any[];
        if (waveItems.length === 0) {
          return res.status(400).json({
            error: "Cannot convert an empty wave with no allocated items.",
          });
        }

        const defaultVendorRow = db
          .prepare("SELECT * FROM suppliers ORDER BY name ASC LIMIT 1")
          .get() as any;

        const vendorGroups = new Map<
          string,
          {
            supplier_id: string | null;
            supplier_name: string;
            supplier_npwp: string | null;
            tax_scheme: TaxScheme;
            payment_terms: string;
            items: any[];
          }
        >();

        for (const wItem of waveItems) {
          const requestedSupId =
            item_supplier_overrides[wItem.id] ||
            wItem.preferred_supplier_id ||
            fallback_supplier_id ||
            defaultVendorRow?.id ||
            null;

          let supObj: any = null;
          if (requestedSupId) {
            supObj = db
              .prepare("SELECT * FROM suppliers WHERE id = ?")
              .get(requestedSupId);
          }
          if (!supObj && defaultVendorRow) {
            supObj = defaultVendorRow;
          }

          const groupKey = supObj?.id || "DEFAULT_VENDOR";
          const existingGroup = vendorGroups.get(groupKey) || {
            supplier_id: supObj?.id || null,
            supplier_name:
              supObj?.name ||
              wItem.preferred_supplier_name ||
              "Preferred Supplier",
            supplier_npwp: supObj?.npwp || null,
            tax_scheme: (supObj?.tax_scheme as TaxScheme) || "DPP_NILAI_LAIN",
            payment_terms: supObj?.payment_terms || "Net 30 Days",
            items: [] as any[],
          };

          existingGroup.items.push(wItem);
          vendorGroups.set(groupKey, existingGroup);
        }

        const createdPos: {
          po_id: string;
          po_number: string;
          supplier_id: string | null;
          supplier_name: string;
          item_count: number;
          grand_total: number;
        }[] = [];

        const txPo = db.transaction(() => {
          for (const group of vendorGroups.values()) {
            const poId = "PO-" + Math.random().toString(36).substring(2, 10);
            const poNumber = `PO-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

            db.prepare(
              `INSERT INTO purchase_orders (
                 id, po_number, supplier_id, supplier_name, supplier_npwp,
                 expected_date, status, urgency, tax_category, tax_scheme,
                 ppn_rate, pph_rate, payment_terms
               ) VALUES (?, ?, ?, ?, ?, ?, 'DRAFTED', ?, 'GOODS_DPP_LAIN', ?, ?, ?, ?)`,
            ).run(
              poId,
              poNumber,
              group.supplier_id,
              group.supplier_name,
              group.supplier_npwp,
              wave.target_arrival_date,
              urgency,
              group.tax_scheme,
              group.tax_scheme === "NON_PKP" ? 0 : Number(ppn_rate) || 12,
              Number(pph_rate) || 0,
              group.payment_terms,
            );

            let dppTotal = 0;
            const touchedPrIds = new Set<string>();

            for (const wItem of group.items) {
              const allocQty = Math.max(
                0.01,
                Number(wItem.allocated_wave_qty || 1),
              );

              const vendorPriceRow =
                group.supplier_id && wItem.item_id
                  ? (db
                      .prepare(
                        "SELECT unit_price FROM item_supplier_prices WHERE item_id = ? AND supplier_id = ? AND unit_price > 0",
                      )
                      .get(wItem.item_id, group.supplier_id) as
                      | { unit_price: number }
                      | undefined)
                  : undefined;

              const finalUnitPrice =
                vendorPriceRow?.unit_price !== undefined
                  ? Number(vendorPriceRow.unit_price)
                  : Math.max(0, Number(wItem.unit_price || 0));

              dppTotal += allocQty * finalUnitPrice;

              const linkedPri = wItem.source_pr_item_id
                ? (db
                    .prepare(
                      "SELECT * FROM pr_items WHERE id = ? AND po_id IS NULL",
                    )
                    .get(wItem.source_pr_item_id) as any)
                : null;

              if (linkedPri) {
                touchedPrIds.add(linkedPri.pr_id);
                const currentPriQty = Number(linkedPri.qty || 0);
                if (currentPriQty > allocQty + 0.0001) {
                  const remainderQty = Number(
                    (currentPriQty - allocQty).toFixed(4),
                  );
                  db.prepare("UPDATE pr_items SET qty = ? WHERE id = ?").run(
                    remainderQty,
                    linkedPri.id,
                  );

                  const splitPriId =
                    "PRI-" + Math.random().toString(36).substring(2, 10);
                  db.prepare(
                    `INSERT INTO pr_items (
                       id, pr_id, item_id, dimension, spec, qty, unit_price, po_id,
                       expected_delivery_date, plan_id, plan_wave_id, parent_pr_item_id
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  ).run(
                    splitPriId,
                    linkedPri.pr_id,
                    wItem.item_id,
                    wItem.dimension || linkedPri.dimension || "",
                    wItem.spec || linkedPri.spec || "",
                    allocQty,
                    finalUnitPrice,
                    poId,
                    wave.target_arrival_date,
                    planId,
                    waveId,
                    linkedPri.parent_pr_item_id || linkedPri.id,
                  );

                  db.prepare(
                    "UPDATE procurement_plan_items SET source_pr_item_id = ? WHERE id = ?",
                  ).run(splitPriId, wItem.id);
                } else {
                  db.prepare(
                    `UPDATE pr_items
                     SET po_id = ?,
                         qty = ?,
                         unit_price = ?,
                         expected_delivery_date = ?,
                         plan_id = ?,
                         plan_wave_id = ?
                     WHERE id = ?`,
                  ).run(
                    poId,
                    allocQty,
                    finalUnitPrice,
                    wave.target_arrival_date,
                    planId,
                    waveId,
                    linkedPri.id,
                  );
                }
              }

              db.prepare(
                `UPDATE procurement_plan_items
                 SET preferred_supplier_id = ?,
                     preferred_supplier_name = ?,
                     unit_price = ?,
                     subtotal_cost = ?,
                     generated_po_id = ?,
                     generated_po_number = ?
                 WHERE id = ?`,
              ).run(
                group.supplier_id,
                group.supplier_name,
                finalUnitPrice,
                allocQty * finalUnitPrice,
                poId,
                poNumber,
                wItem.id,
              );
            }

            for (const prId of touchedPrIds) {
              const remCount = (
                db
                  .prepare(
                    "SELECT COUNT(*) as c FROM pr_items WHERE pr_id = ? AND po_id IS NULL",
                  )
                  .get(prId) as { c: number }
              ).c;
              db.prepare(
                "UPDATE purchase_requests SET status = ? WHERE id = ?",
              ).run(remCount === 0 ? "ORDERED" : "PARTIAL_ORDERED", prId);
            }

            const effectivePpn =
              group.tax_scheme === "NON_PKP" ? 0 : Number(ppn_rate) || 12;
            const breakdown = calculateFinancialBreakdown({
              dpp: dppTotal,
              taxRate: effectivePpn,
              pphRate: Number(pph_rate) || 0,
              taxScheme: group.tax_scheme,
              roundingFactor: 0,
            });

            db.prepare(
              `UPDATE purchase_orders
               SET total_amount = ?, dpp = ?, dpp_nilai_lain = ?, ppn = ?, pph = ?, grand_total = ?
               WHERE id = ?`,
            ).run(
              breakdown.dpp,
              breakdown.dpp,
              breakdown.dppNilaiLain,
              breakdown.ppnAmount,
              breakdown.pphAmount,
              breakdown.grandTotal,
              poId,
            );

            outboxService.enqueue(
              db,
              "PURCHASE_ORDERS",
              poId,
              "CREATE",
              {
                id: poId,
                po_number: poNumber,
                status: "DRAFTED",
                supplier_id: group.supplier_id,
                total_amount: breakdown.grandTotal,
                grand_total: breakdown.grandTotal,
                created_at: new Date().toISOString(),
              },
              "BOTH",
            );

            createdPos.push({
              po_id: poId,
              po_number: poNumber,
              supplier_id: group.supplier_id,
              supplier_name: group.supplier_name,
              item_count: group.items.length,
              grand_total: breakdown.grandTotal,
            });
          }

          const firstPo = createdPos[0];
          const allPoNumbers = createdPos.map((p) => p.po_number).join(", ");

          db.prepare(
            `UPDATE procurement_plan_waves
             SET status = 'PO_DRAFTED',
                 generated_po_id = ?,
                 generated_po_number = ?,
                 generated_pos_json = ?,
                 executed_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          ).run(
            firstPo?.po_id || null,
            allPoNumbers || null,
            JSON.stringify(createdPos),
            waveId,
          );

          const remainingWaves = db
            .prepare(
              "SELECT COUNT(*) as c FROM procurement_plan_waves WHERE plan_id = ? AND status = 'PLANNED'",
            )
            .get(planId) as { c: number };

          db.prepare(
            `UPDATE procurement_plans
             SET status = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          ).run(
            remainingWaves.c === 0 ? "COMPLETED" : "PARTIAL_EXECUTED",
            planId,
          );
        });

        txPo();

        logAudit(
          username,
          "EXECUTE_PLAN_WAVE_PO",
          "PROCUREMENT_PLAN",
          planId,
          `Converted ${plan.plan_code} Wave ${wave.wave_number} into ${createdPos.length} Draft PO(s): ${createdPos.map((p) => `${p.po_number} (${p.supplier_name})`).join(", ")}`,
        );

        res.json({
          success: true,
          po_id: createdPos[0]?.po_id,
          po_number: createdPos[0]?.po_number,
          created_pos: createdPos,
          message:
            createdPos.length === 1
              ? `Draft PO ${createdPos[0].po_number} (${createdPos[0].supplier_name}) created for Wave ${wave.wave_number}`
              : `Created ${createdPos.length} Draft POs by vendor for Wave ${wave.wave_number}: ${createdPos.map((p) => p.po_number).join(", ")}`,
        });
      } catch (error: any) {
        console.error("Failed to convert procurement plan wave:", error);
        res.status(500).json({
          error: error.message || "Failed to convert wave to Purchase Order",
        });
      }
    },
  );

  // 7. Cancel / Archive a Procurement Plan & Rollback Remaining Locked PR Items
  purchasingRouter.delete(
    "/api/purchasing/procurement-plans/:id",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const planId = req.params.id;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        db.transaction(() => {
          rollbackPrItemsForPlanOrWave({ planId });

          db.prepare(
            "UPDATE procurement_plans SET status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          ).run(planId);
        })();

        logAudit(
          username,
          "CANCEL_PROCUREMENT_PLAN",
          "PROCUREMENT_PLAN",
          planId,
          `Cancelled/Archived Procurement Plan ${planId} and returned remaining PR quantities to active queue`,
        );

        res.json({
          success: true,
          message:
            "Procurement Plan cancelled. Remaining PR quantities returned to active queue.",
        });
      } catch (error: any) {
        console.error("Failed to archive procurement plan:", error);
        res.status(500).json({ error: "Failed to cancel procurement plan" });
      }
    },
  );

  // 7b. Reset All Active Procurement Plans to 0 & Return All Unexecuted PR Items to Queue
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/reset-all",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        const activePlans = db
          .prepare(
            "SELECT id, plan_code FROM procurement_plans WHERE status != 'ARCHIVED'",
          )
          .all() as { id: string; plan_code: string }[];

        let resetCount = 0;
        db.transaction(() => {
          for (const p of activePlans) {
            rollbackPrItemsForPlanOrWave({ planId: p.id });
            db.prepare(
              "UPDATE procurement_plans SET status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            ).run(p.id);
            resetCount++;
          }
        })();

        if (resetCount > 0) {
          logAudit(
            username,
            "RESET_ALL_PROCUREMENT_PLANS",
            "PROCUREMENT_PLAN",
            "ALL",
            `Reset ${resetCount} active procurement plan(s) to 0 and returned all unexecuted PR quantities to active queue`,
          );
        }

        res.json({
          ok: true,
          reset_count: resetCount,
          message: `Reset ${resetCount} procurement plan(s) to 0. All unexecuted PR items returned to active queue.`,
        });
      } catch (error: any) {
        console.error("Failed to reset all procurement plans:", error);
        res.status(500).json({
          error: error.message || "Failed to reset procurement plans",
        });
      }
    },
  );

  // 9. Re-Sync Saved Procurement Plan Wave Dates with Production Setup & Master Station/WOT Schedule
  purchasingRouter.post(
    "/api/purchasing/procurement-plans/:id/sync-master-dates",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const planId = req.params.id;
        const username =
          (req as any).username ||
          (req.headers["x-user-email"] as string) ||
          "Purchasing";

        const result = syncPlanWavesWithMasterDatesByPlanId(planId, username);
        if (!result.ok) {
          return res.status(result.status || 400).json({ error: result.error });
        }

        res.json(result);
      } catch (error: any) {
        console.error("Failed to sync wave dates with master schedule:", error);
        res.status(500).json({
          error:
            error.message || "Failed to sync wave dates with master schedule",
        });
      }
    },
  );
}

