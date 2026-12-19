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
  syncPlanItemsSsotPricingAndAudit,
} from "../../services/procurementPlanEngineService.ts";
import { computeProjectPlanningInputHash } from "../../services/production/productionSchedulerV2.ts";
import {
  getShippableWotsForProject,
  quarantineLegacyWaveDeliveries,
} from "../../services/sales/deliveryManifestArService.ts";

export function registerProcurementPlanQueryRoutes(purchasingRouter: Router) {
  ensureProcurementPlanSchema();

  // 1. Get Candidate Projects from BOM MRP Netting + Open PR Queue + Setup Master & BOP Context
  purchasingRouter.get(
    "/api/purchasing/procurement-plans/candidates",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (_req, res) => {
      try {
        ensureProcurementPlanSchema();

        // Collect all active manufacturing projects with BOMs, BOPs, or open PRs
        const activeProjects = db
          .prepare(
            `SELECT DISTINCT
               p.id as project_id,
               p.name as project_name,
               COALESCE(p.spk_number, s.spk_number) as spk_number,
               p.start_date as wo_start_date,
               COALESCE(NULLIF(p.planned_completion_date, ''), NULLIF(p.due_date, '2099-12-31'), s.target_completion_date, s.due_date) as wo_end_date,
               COALESCE(p.is_master_set, 0) as is_master_set,
               COALESCE(p.qty, 50) as target_order_qty,
               COALESCE(p.lot_size, 10) as master_lot_size,
               COALESCE(p.shift_hours, 8) as shift_hours,
               COALESCE(p.factory_factor, 85) as factory_factor,
               p.bom_status as bom_status,
               p.bop_status as bop_status,
               p.status as project_status
             FROM projects p
             LEFT JOIN spks s ON s.project_id = p.id OR s.spk_number = p.spk_number
             WHERE COALESCE(p.status, 'ACTIVE') NOT IN ('FINISHED', 'COMPLETED', 'CLOSED', 'CANCELLED', 'ARCHIVED', 'INTERNAL_OVERHEAD')
               AND p.id NOT IN ('CONSUMABLE', 'TRANSPORTATION', 'OTHERS', 'GENERAL')
               AND UPPER(COALESCE(p.name, '')) NOT LIKE '%CONSUMABLE%'
               AND UPPER(COALESCE(p.name, '')) NOT LIKE '%TRANSPORTATION%'
               AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHER PROCUREMENT%'
               AND UPPER(COALESCE(p.name, '')) NOT LIKE '%OTHERS PROCUREMENT%'
               AND UPPER(COALESCE(p.name, '')) NOT LIKE '%GENERAL PROCUREMENT%'
             ORDER BY p.created_at DESC`,
          )
          .all() as any[];

        const existingPlansByProject = new Map<string, any>();
        const savedPlans = db
          .prepare(
            "SELECT id, plan_code, project_id, status, total_waves FROM procurement_plans WHERE status != 'ARCHIVED'",
          )
          .all() as any[];
        savedPlans.forEach((sp) => {
          existingPlansByProject.set(sp.project_id, sp);
        });

        const prCandidates: any[] = [];
        const diagnosticErrors: Array<{ project_id: string; project_name: string; error: string }> = [];

        for (const row of activeProjects) {
          const bomStatusUpper = String(row.bom_status || "DRAFT").toUpperCase();
          const bopStatusUpper = String(row.bop_status || "DRAFT").toUpperCase();

          try {
            const ctx = resolveProjectManufacturingContext(row.project_id);

            const openPrDocs = db
              .prepare(
                `SELECT COUNT(DISTINCT pr.id) as pr_doc_count, GROUP_CONCAT(DISTINCT pr.pr_number) as pr_numbers
                 FROM pr_items pri
                 JOIN purchase_requests pr ON pri.pr_id = pr.id
                 WHERE COALESCE(pr.project_id, 'GENERAL') = ?
                   AND pri.po_id IS NULL
                   AND COALESCE(pr.archived, 0) = 0
                   AND pr.status NOT IN ('CANCELLED', 'REVISION')`,
              )
              .get(row.project_id) as any;

            const totalQty = Number(
              ctx.items.reduce((s, it) => s + Number(it.qty || 0), 0).toFixed(2),
            );
            const totalBudget = Math.round(
              ctx.items.reduce(
                (s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0),
                0,
              ),
            );

            const stationNames = ctx.stationClusters
              .map((c) => `${c.station_code} (${c.process_names[0] || c.station_name})`)
              .filter(Boolean);

            const unallocatedCount = Array.isArray(ctx.mrpSummary.unallocated_bom_items)
              ? ctx.mrpSummary.unallocated_bom_items.length
              : 0;
            const readinessBlockers: string[] = [];
            if (bomStatusUpper !== "AUTHORIZED") {
              readinessBlockers.push(`BOM belum AUTHORIZED (${bomStatusUpper})`);
            }
            if (bopStatusUpper !== "AUTHORIZED") {
              readinessBlockers.push(`BOP belum AUTHORIZED (${bopStatusUpper})`);
            }
            if (ctx.mrpSummary.total_bom_items === 0 && ctx.items.length === 0) {
              readinessBlockers.push("Belum ada item BOM pada proyek ini");
            }
            if (unallocatedCount > 0) {
              readinessBlockers.push(
                `${unallocatedCount} material BOM belum dialokasikan 100% ke kartu produk BOP`,
              );
            }

            prCandidates.push({
              project_id: row.project_id,
              project_name: row.project_name,
              spk_number: row.spk_number || null,
              project_status: row.project_status || "ACTIVE",
              is_master_set: Boolean(row.is_master_set),
              bom_status: bomStatusUpper,
              bop_status: bopStatusUpper,
              bom_to_bop_allocation_pct: ctx.mrpSummary.bom_to_bop_allocation_pct,
              unallocated_bom_count: unallocatedCount,
              is_ready_for_submit: readinessBlockers.length === 0,
              readiness_blockers: readinessBlockers,
              integration_error: null,
              wo_start_date: ctx.masterSchedule.master_start_date || null,
              wo_end_date: ctx.masterSchedule.master_end_date || null,
              target_order_qty: ctx.masterSchedule.target_order_qty,
              master_lot_size: ctx.masterSchedule.master_lot_size,
              total_wot_lots: ctx.masterSchedule.total_wot_lots,
              shift_hours: ctx.masterSchedule.shift_hours,
              factory_factor: ctx.masterSchedule.factory_factor,
              wo_bop_steps_count: ctx.bopSteps.length,
              wo_stations_summary:
                stationNames.length > 0
                  ? stationNames.slice(0, 3).join(" → ")
                  : null,
              source_type: ctx.mrpSummary.source_mode,
              mrp_summary: ctx.mrpSummary,
              takt_summary: ctx.taktSummary,
              production_linkage: ctx.productionLinkage,
              pending_item_count: ctx.items.length,
              pr_doc_count: Number(openPrDocs?.pr_doc_count || 0),
              pr_numbers: openPrDocs?.pr_numbers
                ? String(openPrDocs.pr_numbers).split(",")
                : [],
              total_lot_qty: totalQty,
              total_estimated_budget: totalBudget,
              is_high_volume_recommended:
                ctx.masterSchedule.total_wot_lots > 1 || ctx.bopSteps.length > 1,
              existing_plan: existingPlansByProject.get(row.project_id) || null,
            });
          } catch (projErr: any) {
            const errMsg = projErr?.message || "Unexpected MRP resolution error";
            console.error(
              `[ProcurementPlan] Isolated error resolving project ${row.project_id}:`,
              projErr,
            );
            diagnosticErrors.push({
              project_id: row.project_id,
              project_name: row.project_name || row.project_id,
              error: errMsg,
            });
            prCandidates.push({
              project_id: row.project_id,
              project_name: row.project_name || row.project_id,
              spk_number: row.spk_number || null,
              project_status: row.project_status || "ACTIVE",
              is_master_set: Boolean(row.is_master_set),
              bom_status: bomStatusUpper,
              bop_status: bopStatusUpper,
              bom_to_bop_allocation_pct: 0,
              unallocated_bom_count: 0,
              is_ready_for_submit: false,
              readiness_blockers: [`Integrasi MRP gagal: ${errMsg}`],
              integration_error: errMsg,
              wo_start_date: row.wo_start_date || null,
              wo_end_date: row.wo_end_date || null,
              target_order_qty: Number(row.target_order_qty || 1),
              master_lot_size: Number(row.master_lot_size || 1),
              total_wot_lots: 1,
              shift_hours: Number(row.shift_hours || 8),
              factory_factor: Number(row.factory_factor || 85),
              wo_bop_steps_count: 0,
              wo_stations_summary: null,
              source_type: "BOM_MRP",
              mrp_summary: null,
              pending_item_count: 0,
              pr_doc_count: 0,
              pr_numbers: [],
              total_lot_qty: 0,
              total_estimated_budget: 0,
              is_high_volume_recommended: false,
              existing_plan: existingPlansByProject.get(row.project_id) || null,
            });
          }
        }

        res.json({
          pr_candidates: prCandidates,
          diagnostics: {
            total_active_projects: activeProjects.length,
            ready_projects_count: prCandidates.filter((c) => c.is_ready_for_submit).length,
            blocked_projects_count: prCandidates.filter((c) => !c.is_ready_for_submit).length,
            error_count: diagnosticErrors.length,
            errors: diagnosticErrors,
          },
        });
      } catch (error: any) {
        console.error("Failed to fetch procurement plan candidates:", error);
        res.status(500).json({
          error: "Failed to fetch procurement plan candidates",
          details: error.message,
        });
      }
    },
  );

  // 2. List all active Saved Procurement Plans
  purchasingRouter.get(
    "/api/purchasing/procurement-plans",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (_req, res) => {
      try {
        ensureProcurementPlanSchema();
        const plans = db
          .prepare(
            `SELECT
               pp.*,
               p.start_date as wo_start_date,
               COALESCE(NULLIF(p.planned_completion_date, ''), NULLIF(p.due_date, '2099-12-31')) as wo_end_date,
               COALESCE(p.is_master_set, 0) as is_master_set,
               COALESCE(p.qty, 50) as target_order_qty,
               COALESCE(p.lot_size, pp.master_lot_size, 10) as resolved_lot_size,
               COALESCE(p.shift_hours, pp.shift_hours, 8) as resolved_shift_hours,
               COALESCE(p.factory_factor, pp.factory_factor, 85) as resolved_factory_factor,
               p.bop_status as bop_status,
               (SELECT COUNT(*) FROM bill_of_processes bop WHERE bop.project_id = pp.project_id OR bop.project_id = pp.spk_number) as wo_bop_steps_count
             FROM procurement_plans pp
             LEFT JOIN projects p ON pp.project_id = p.id
             WHERE pp.status != 'ARCHIVED'
             ORDER BY pp.created_at DESC`,
          )
          .all() as any[];

        const todayIso = new Date().toISOString().split("T")[0];

        const enriched = plans.map((plan) => {
          const initialWaves = db
            .prepare(
              `SELECT id, status FROM procurement_plan_waves WHERE plan_id = ?`,
            )
            .all(plan.id) as { id: string; status: string }[];
          for (const iw of initialWaves) {
            if (iw.status !== "PLANNED") {
              reconcileWaveAndPlanLifecycleByWaveId(iw.id);
            }
          }

          syncPlanItemsSsotPricingAndAudit(plan.id);

          const refreshedPlan = db
            .prepare("SELECT status, total_estimated_budget, rfq_items_count, is_budget_final, ssot_migrated_at, schedule_version_id, input_hash FROM procurement_plans WHERE id = ?")
            .get(plan.id) as {
              status: string;
              total_estimated_budget?: number;
              rfq_items_count?: number;
              is_budget_final?: number;
              ssot_migrated_at?: string | null;
              schedule_version_id?: string | null;
              input_hash?: string | null;
            } | undefined;
          if (refreshedPlan?.status) {
            plan.status = refreshedPlan.status;
          }
          if (refreshedPlan) {
            plan.total_estimated_budget = refreshedPlan.total_estimated_budget ?? plan.total_estimated_budget;
            plan.rfq_items_count = refreshedPlan.rfq_items_count ?? 0;
            plan.is_budget_final = refreshedPlan.is_budget_final ?? 1;
            plan.ssot_migrated_at = refreshedPlan.ssot_migrated_at ?? plan.ssot_migrated_at;
            plan.schedule_version_id = refreshedPlan.schedule_version_id ?? plan.schedule_version_id;
            plan.input_hash = refreshedPlan.input_hash ?? plan.input_hash;
          }

          const waves = db
            .prepare(
              `SELECT * FROM procurement_plan_waves
               WHERE plan_id = ?
               ORDER BY wave_number ASC`,
            )
            .all(plan.id) as any[];

          const items = db
            .prepare(
              `SELECT * FROM procurement_plan_items
               WHERE plan_id = ?
               ORDER BY wave_number ASC, step_sequence ASC`,
            )
            .all(plan.id) as any[];

          const ctx = resolveProjectManufacturingContext(plan.project_id);
          const clusterByStationId = new Map(
            ctx.stationClusters.map((c) => [c.station_id, c]),
          );
          const bufferDays = Math.max(
            1,
            Number(plan.lead_time_buffer_days || 3),
          );

          // Build lookup from consumer PROCESS step or PRODUCT step to its feeding PRODUCT card
          const productCardByStepId = new Map<
            string,
            {
              product_node_id: string;
              product_node_name: string;
              consuming_process_name: string;
              formatted_step_name: string;
            }
          >();
          for (const s of ctx.bopSteps) {
            if (String(s.node_type || "PROCESS").toUpperCase() !== "PRODUCT") {
              continue;
            }
            const prodId = String(s.id || "");
            const prodName = String(s.process_name || "Material Card");
            const consumer = ctx.bopSteps.find((cand) => {
              if (
                String(cand.node_type || "PROCESS").toUpperCase() === "PRODUCT"
              ) {
                return false;
              }
              let preds: string[] = [];
              try {
                preds = Array.isArray(cand.predecessor_ids)
                  ? cand.predecessor_ids.map(String)
                  : JSON.parse(cand.predecessor_ids || "[]").map(String);
              } catch (_e) {
                preds = [];
              }
              return preds.includes(prodId) || preds.includes(prodName);
            });
            const consumerName = String(
              consumer?.process_name || prodName,
            );
            const info = {
              product_node_id: prodId,
              product_node_name: prodName,
              consuming_process_name: consumerName,
              formatted_step_name: consumer
                ? `[${prodName}] → ${consumerName}`
                : prodName,
            };
            productCardByStepId.set(prodId, info);
            if (consumer?.id) {
              productCardByStepId.set(String(consumer.id), info);
            }
          }

          const wavesWithItems = waves.map((w, wIdx) => {
            let parsedPos: {
              po_id: string;
              po_number: string;
              supplier_name: string;
              status?: string;
            }[] = [];
            if (w.generated_pos_json) {
              try {
                parsedPos = JSON.parse(w.generated_pos_json);
              } catch (_e) {
                parsedPos = [];
              }
            } else if (w.generated_po_id && w.generated_po_number) {
              parsedPos = [
                {
                  po_id: w.generated_po_id,
                  po_number: w.generated_po_number,
                  supplier_name: "Supplier",
                },
              ];
            }

            const waveItems = items
              .filter((it) => it.wave_id === w.id)
              .map((it) => {
                const normPriority = normalizePriorityTier(it.priority_tier);
                const fallbackScore =
                  normPriority === "CRITICAL_MAIN"
                    ? 88
                    : normPriority === "CORE_PROCESS"
                      ? 55
                      : 26;
                const score = Number(it.priority_score || fallbackScore);
                const isCrit = Boolean(it.is_critical_path);
                const downCount = Number(it.downstream_process_count || 1);
                const totCount = Number(it.total_process_count || 1);
                const fallbackReason = `${isCrit ? "CPM" : `Float ${Number(it.float_hours || 0)}h`} · Blocks ${downCount}/${totCount} steps`;
                const matchedProdCard = it.bop_step_id
                  ? productCardByStepId.get(String(it.bop_step_id))
                  : undefined;
                const resolvedProcessStepName =
                  matchedProdCard?.formatted_step_name ||
                  it.process_step_name ||
                  "Manufacturing";
                const itemNeedDate =
                  it.station_need_date || w.production_need_date || todayIso;
                const itemSched =
                  w.status === "GRN_RECEIVED"
                    ? {
                        target_order_date: w.target_order_date || todayIso,
                        target_arrival_date: w.target_arrival_date || todayIso,
                        expected_delivery_date:
                          it.feasible_delivery_date ||
                          w.feasible_arrival_date ||
                          w.target_arrival_date ||
                          todayIso,
                        delay_gap_days: 0,
                        is_expedite_required: false,
                        is_bottleneck: false,
                      }
                    : resolveClampedItemDeliveryDate({
                        productionNeedDate: itemNeedDate,
                        bufferWorkingDays: bufferDays,
                        leadTimeDays: Number(it.lead_time_days || 4),
                        todayIso,
                      });
                return {
                  ...it,
                  process_step_name: resolvedProcessStepName,
                  product_node_id:
                    it.product_node_id || matchedProdCard?.product_node_id || null,
                  product_node_name:
                    it.product_node_name ||
                    matchedProdCard?.product_node_name ||
                    null,
                  consuming_process_name:
                    it.consuming_process_name ||
                    matchedProdCard?.consuming_process_name ||
                    it.process_step_name ||
                    null,
                  priority_tier: normPriority,
                  priority_score: score,
                  priority_reason: it.priority_reason || fallbackReason,
                  downstream_process_count: downCount,
                  total_process_count: totCount,
                  float_hours: Number(it.float_hours || 0),
                  is_priority_manual_override: false,
                  is_critical_path: isCrit,
                  lot_sizing_policy: normalizeLotSizingPolicy(it.lot_sizing_policy),
                  is_rfq: Boolean(it.is_rfq) || Number(it.unit_price || 0) <= 0,
                  price_source: it.price_source || (Number(it.unit_price || 0) > 0 ? "SUPPLIER_PRICE_MATRIX" : "RFQ_UNPRICED"),
                  price_as_of: it.price_as_of || null,
                  feasible_delivery_date: itemSched.expected_delivery_date,
                  expected_delivery_date: itemSched.expected_delivery_date,
                  delay_gap_days: itemSched.delay_gap_days,
                  is_expedite_required: itemSched.is_expedite_required,
                  is_bottleneck: itemSched.is_bottleneck,
                };
              });

            const maxLeadTime = waveItems.reduce(
              (m, it) => Math.max(m, Number(it.lead_time_days || 4)),
              4,
            );
            const prevWave = wIdx > 0 ? waves[wIdx - 1] : null;
            const intervalFromPrev = prevWave
              ? Math.max(
                  0,
                  daysBetweenIso(
                    prevWave.production_need_date,
                    w.production_need_date,
                  ),
                )
              : 0;

            const orderDate = w.target_order_date || todayIso;
            const arrivalDate = w.target_arrival_date || todayIso;
            const prodNeedDate = w.production_need_date || arrivalDate;
            const qcBufferDaysWave =
              Number.isFinite(Number(w.qc_buffer_days)) && Number(w.qc_buffer_days) >= 0
                ? Number(w.qc_buffer_days)
                : resolveQcBufferDays(bufferDays);
            const waveEvalSaved = evaluateWaveWorkingDaySchedule({
              orderDate,
              arrivalDate,
              productionNeedDate: prodNeedDate,
              maxLeadTimeDays: maxLeadTime,
              bufferWorkingDays: bufferDays,
              qcBufferDays: qcBufferDaysWave,
              todayIso,
            });

            const feasibleOrderDate =
              w.status === "GRN_RECEIVED"
                ? orderDate
                : waveEvalSaved.feasible_order_date;
            const maxItemFeasibleArrival = waveItems.reduce(
              (maxDate, it) =>
                it.feasible_delivery_date && it.feasible_delivery_date > maxDate
                  ? it.feasible_delivery_date
                  : maxDate,
              waveEvalSaved.feasible_arrival_date,
            );
            const feasibleArrivalDate =
              w.status === "GRN_RECEIVED"
                ? arrivalDate
                : maxItemFeasibleArrival > waveEvalSaved.feasible_arrival_date
                  ? maxItemFeasibleArrival
                  : waveEvalSaved.feasible_arrival_date;
            const qcReadyDateWave =
              w.qc_ready_date || waveEvalSaved.qc_ready_date;
            const feasibleQcReadyWave =
              w.status === "GRN_RECEIVED"
                ? qcReadyDateWave
                : qcBufferDaysWave > 0
                  ? addDaysIso(feasibleArrivalDate, qcBufferDaysWave)
                  : feasibleArrivalDate;

            const stCluster = clusterByStationId.get(w.station_id);
            const processDurationDays = Math.max(
              1,
              Math.ceil(
                ((stCluster?.wot_hours || 6) *
                  Math.max(1, Number(plan.wot_lots_per_wave || 1))) /
                  Math.max(1, Number(plan.resolved_shift_hours || 8)),
              ),
            );
            const processEndDate = addDaysIso(
              prodNeedDate,
              processDurationDays,
            );
            const plannedSlackDays = daysBetweenIso(qcReadyDateWave, prodNeedDate);
            const feasibleSlackDays = daysBetweenIso(
              feasibleQcReadyWave,
              prodNeedDate,
            );
            const bottleneckDelayDays =
              w.status === "GRN_RECEIVED"
                ? 0
                : Math.max(0, -feasibleSlackDays, -plannedSlackDays);
            const isBottleneck =
              w.status !== "GRN_RECEIVED" &&
              (feasibleQcReadyWave > prodNeedDate ||
                qcReadyDateWave > prodNeedDate);
            const bottleneckSeverity: "CRITICAL" | "WARNING" | "OPTIMAL" =
              isBottleneck
                ? "CRITICAL"
                : ["PLANNED", "PR_CREATED", "PR_DRAFTED"].includes(
                      String(w.status || "PLANNED").toUpperCase(),
                    ) &&
                    (orderDate < todayIso ||
                      feasibleSlackDays < Math.max(0, bufferDays - qcBufferDaysWave))
                  ? "WARNING"
                  : "OPTIMAL";

            const uniqueWaveSuppliers = Array.from(
              new Set(
                waveItems.map((it) => it.preferred_supplier_name).filter(Boolean),
              ),
            );
            const resolvedSupplierName =
              w.supplier_name ||
              (uniqueWaveSuppliers.length === 1
                ? uniqueWaveSuppliers[0]
                : uniqueWaveSuppliers.length > 1
                  ? `${uniqueWaveSuppliers[0]} +${uniqueWaveSuppliers.length - 1}`
                  : "Preferred Supplier");
            const resolvedSupplierId =
              w.supplier_id ||
              (uniqueWaveSuppliers.length === 1
                ? waveItems.find((it) => it.preferred_supplier_id)?.preferred_supplier_id ||
                  null
                : null);
            const uniqueWaveItems = Array.from(
              new Set(waveItems.map((it) => it.item_name).filter(Boolean)),
            );
            const resolvedMaterialSummary =
              w.material_summary ||
              (uniqueWaveItems.length === 0
                ? w.station_focus || "Material Batch"
                : uniqueWaveItems.length === 1
                  ? uniqueWaveItems[0]
                  : `${uniqueWaveItems[0]} +${uniqueWaveItems.length - 1} SKUs`);

            const resolvedWaveProcesses = Array.from(
              new Set(
                waveItems
                  .map((it) => it.consuming_process_name || it.process_step_name)
                  .filter(Boolean),
              ),
            );
            const processSummary =
              resolvedWaveProcesses.length > 0
                ? resolvedWaveProcesses.slice(0, 2).join(" · ")
                : w.bop_process_summary || w.station_focus || "Process Stage";
            const bottleneckReason =
              bottleneckSeverity === "CRITICAL"
                ? `Supply Bottleneck: ${resolvedSupplierName} QC Ready (${feasibleQcReadyWave}) exceeds Floor Need (${prodNeedDate}) by ${bottleneckDelayDays}wd (${maxLeadTime}wd LT + ${qcBufferDaysWave}wd QC)`
                : bottleneckSeverity === "WARNING"
                  ? `Prep Buffer Compressed: PO Release (${orderDate}) is past due. Floor slack before ${processSummary} (${prodNeedDate}) is ${Math.max(0, feasibleSlackDays)}wd`
                  : `Optimal Material Readiness: ${resolvedSupplierName} QC Ready (${qcReadyDateWave}) clears ${plannedSlackDays}wd ahead of ${processSummary} (${prodNeedDate})`;

            const criticalCount = waveItems.filter(
              (it) => it.priority_tier === "CRITICAL_MAIN",
            ).length;
            const coreCount = waveItems.filter(
              (it) => it.priority_tier === "CORE_PROCESS",
            ).length;
            const supportingCount = waveItems.filter(
              (it) => it.priority_tier === "SUPPORTING",
            ).length;

            return {
              ...w,
              supplier_id: resolvedSupplierId,
              supplier_name: resolvedSupplierName,
              material_summary: resolvedMaterialSummary,
              order_window_label:
                w.order_window_label ||
                `Rel ${orderDate.slice(5)} → ETA ${arrivalDate.slice(5)} → QC ${qcReadyDateWave.slice(5)} → Need ${prodNeedDate.slice(5)}`,
              qc_ready_date: qcReadyDateWave,
              qc_buffer_days: qcBufferDaysWave,
              feasible_qc_ready_date: feasibleQcReadyWave,
              schedule_source: w.schedule_source || ctx.productionLinkage.schedule_source,
              bop_process_summary: processSummary,
              priority_focus: normalizePriorityTier(w.priority_focus),
              critical_items_count: criticalCount,
              core_items_count: coreCount,
              supporting_items_count: supportingCount,
              max_lead_time_days: maxLeadTime,
              interval_from_prev_days: intervalFromPrev,
              feasible_order_date: feasibleOrderDate,
              feasible_arrival_date: feasibleArrivalDate,
              process_start_date: prodNeedDate,
              process_end_date: processEndDate,
              process_duration_days: processDurationDays,
              planned_slack_days: plannedSlackDays,
              feasible_slack_days: feasibleSlackDays,
              bottleneck_delay_days: bottleneckDelayDays,
              is_bottleneck: isBottleneck,
              bottleneck_severity: bottleneckSeverity,
              bottleneck_reason: bottleneckReason,
              is_expedite_required:
                w.status !== "GRN_RECEIVED" &&
                (Boolean(w.is_expedite_required) ||
                  String(w.target_order_date || "") < todayIso),
              generated_pos: parsedPos,
              items: waveItems,
            };
          });

          const executedCount = waves.filter(
            (w) => w.status !== "PLANNED",
          ).length;

          const wave1 = wavesWithItems[0] || null;
          const isHorizonDrifted = Boolean(
            plan.wo_start_date &&
              wave1 &&
              wave1.status === "PLANNED" &&
              String(wave1.production_need_date).slice(0, 10) !==
                String(plan.wo_start_date).slice(0, 10),
          );

          const totalOrderQty = Math.max(1, Number(plan.target_order_qty || 50));
          const resolvedLotSize = Math.max(
            1,
            Number(plan.resolved_lot_size || plan.master_lot_size || 10),
          );
          const totalWotLots = Math.max(
            1,
            Math.ceil(totalOrderQty / resolvedLotSize),
          );

          const allTimelineDates = [
            todayIso,
            ctx.masterSchedule.master_start_date,
            ctx.masterSchedule.master_end_date,
            ...wavesWithItems.flatMap((w) => [
              w.target_order_date,
              w.target_arrival_date,
              w.qc_ready_date,
              w.feasible_arrival_date,
              w.production_need_date,
              w.process_end_date,
            ]),
          ].filter(Boolean) as string[];
          allTimelineDates.sort();

          const maxBottleneckDelayDays = wavesWithItems.reduce(
            (m, w) => Math.max(m, Number(w.bottleneck_delay_days || 0)),
            0,
          );

          return {
            ...plan,
            strategy_mode: normalizeStrategyMode(plan.strategy_mode),
            wave_strategy: plan.wave_strategy || "OPTIMAL_WAVE",
            schedule_source: plan.schedule_source || "AUTO_OPTIMIZER",
            order_deadline: plan.order_deadline || null,
            wave_optimizer: (() => {
              if (!plan.auto_wave_snapshot_json) return null;
              try {
                return JSON.parse(plan.auto_wave_snapshot_json);
              } catch {
                return null;
              }
            })(),
            master_lot_size: resolvedLotSize,
            total_wot_lots: totalWotLots,
            shift_hours: Number(plan.resolved_shift_hours || 8),
            factory_factor: Number(plan.resolved_factory_factor || 85),
            is_master_set: Boolean(plan.is_master_set),
            is_horizon_drifted: isHorizonDrifted,
            schedule_version_id: plan.schedule_version_id || null,
            input_hash: plan.input_hash || null,
            current_input_hash: computeProjectPlanningInputHash(plan.project_id),
            is_schedule_stale: Boolean(
              plan.input_hash && plan.input_hash !== computeProjectPlanningInputHash(plan.project_id),
            ),
            executed_waves_count: executedCount,
            rfq_items_count: Number(plan.rfq_items_count || 0),
            is_budget_final: Boolean(plan.is_budget_final ?? (Number(plan.rfq_items_count || 0) === 0 ? 1 : 0)),
            mrp_summary: ctx.mrpSummary,
            takt_summary: ctx.taktSummary,
            production_linkage: ctx.productionLinkage,
            gantt_correlation: {
              timeline_start_date: allTimelineDates[0] || todayIso,
              timeline_end_date:
                allTimelineDates[allTimelineDates.length - 1] ||
                ctx.masterSchedule.master_end_date,
              today_date: todayIso,
              master_start_date: ctx.masterSchedule.master_start_date,
              master_end_date: ctx.masterSchedule.master_end_date,
              total_bottleneck_waves: wavesWithItems.filter(
                (w) => w.bottleneck_severity === "CRITICAL",
              ).length,
              total_warning_waves: wavesWithItems.filter(
                (w) => w.bottleneck_severity === "WARNING",
              ).length,
              total_optimal_waves: wavesWithItems.filter(
                (w) => w.bottleneck_severity === "OPTIMAL",
              ).length,
              max_bottleneck_delay_days: maxBottleneckDelayDays,
              recommended_project_start_date:
                maxBottleneckDelayDays > 0
                  ? addDaysIso(
                      ctx.masterSchedule.master_start_date,
                      maxBottleneckDelayDays,
                    )
                  : ctx.masterSchedule.master_start_date,
              bop_step_schedules: ctx.stepSchedules,
            },
            critical_items_count: items.filter(
              (it) => normalizePriorityTier(it.priority_tier) === "CRITICAL_MAIN",
            ).length,
            core_items_count: items.filter(
              (it) => normalizePriorityTier(it.priority_tier) === "CORE_PROCESS",
            ).length,
            supporting_items_count: items.filter(
              (it) => normalizePriorityTier(it.priority_tier) === "SUPPORTING",
            ).length,
            ...(() => {
              // 1. Resolve Single Master Project PR & Wave-Split PR Lines
              const candidateMasterPrId =
                plan.master_pr_id ||
                wavesWithItems.find((w) => w.generated_pr_id)?.generated_pr_id ||
                items.find(
                  (it) =>
                    it.source_pr_id &&
                    !String(it.source_pr_id).startsWith("BOM-MRP-"),
                )?.source_pr_id ||
                null;

              let masterPrRow: any = null;
              if (candidateMasterPrId) {
                masterPrRow = db
                  .prepare(
                    `SELECT id, pr_number, title, requester_name, department, status, notes, created_at
                     FROM purchase_requests
                     WHERE id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0`,
                  )
                  .get(candidateMasterPrId) as any;
              }
              if (!masterPrRow && plan.project_id) {
                masterPrRow = db
                  .prepare(
                    `SELECT id, pr_number, title, requester_name, department, status, notes, created_at
                     FROM purchase_requests
                     WHERE project_id = ? AND status != 'CANCELLED' AND COALESCE(archived, 0) = 0
                     ORDER BY created_at DESC LIMIT 1`,
                  )
                  .get(plan.project_id) as any;
              }

              const syncedWavesCount = wavesWithItems.filter(
                (w) =>
                  Boolean(w.generated_pr_id) ||
                  [
                    "PR_DRAFTED",
                    "PR_AUTHORIZED",
                    "PO_DRAFTED",
                    "PO_ISSUED",
                    "GRN_PARTIAL",
                    "GRN_RECEIVED",
                  ].includes(String(w.status || "").toUpperCase()),
              ).length;

              const prLines = wavesWithItems.flatMap((w) =>
                (w.items || []).map((it: any) => {
                  let prItemRow: any = null;
                  if (
                    it.source_pr_item_id &&
                    !String(it.source_pr_item_id).startsWith("BOM-MRP-")
                  ) {
                    prItemRow = db
                      .prepare(
                        `SELECT pri.*, po.po_number as linked_po_number, po.status as linked_po_status
                         FROM pr_items pri
                         LEFT JOIN purchase_orders po ON pri.po_id = po.id
                         WHERE pri.id = ?`,
                      )
                      .get(it.source_pr_item_id) as any;
                  }

                  const resolvedPoNum =
                    it.generated_po_number ||
                    prItemRow?.linked_po_number ||
                    null;
                  const resolvedPoStatus =
                    prItemRow?.linked_po_status || null;
                  const rawWaveStatus = String(w.status || "PLANNED").toUpperCase();
                  const masterPrStatusUpper = String(
                    masterPrRow?.status || "UNSYNCED",
                  ).toUpperCase();

                  const lineStatus =
                    rawWaveStatus === "GRN_RECEIVED" ||
                    resolvedPoStatus === "RECEIVED"
                      ? "GRN_RECEIVED"
                      : resolvedPoNum ||
                          rawWaveStatus === "PO_ISSUED" ||
                          rawWaveStatus === "PO_DRAFTED"
                        ? "PO_LINKED"
                        : masterPrStatusUpper === "AUTHORIZED" ||
                            masterPrStatusUpper === "APPROVED" ||
                            masterPrStatusUpper === "ORDERED" ||
                            rawWaveStatus === "PR_AUTHORIZED"
                          ? "PR_AUTHORIZED"
                          : masterPrRow &&
                              (Boolean(prItemRow?.plan_wave_id) ||
                                Boolean(w.generated_pr_id))
                            ? "PR_DRAFTED"
                            : "UNSYNCED";

                  return {
                    plan_item_id: it.id,
                    pr_item_id: prItemRow?.id || it.source_pr_item_id || null,
                    pr_id: masterPrRow?.id || it.source_pr_id || null,
                    pr_number:
                      masterPrRow?.pr_number || it.source_pr_number || null,
                    wave_id: w.id,
                    wave_number: w.wave_number,
                    wave_name: w.wave_name,
                    station_focus: w.station_focus,
                    bop_process_summary: w.bop_process_summary,
                    wot_lot_range: w.wot_lot_range,
                    lot_split_label:
                      it.lot_split_label ||
                      `Wave ${w.wave_number} (${w.wot_lot_range || "Batch"})`,
                    item_id: it.item_id,
                    item_code: it.item_code,
                    item_name: it.item_name,
                    dimension: it.dimension,
                    spec: it.spec,
                    uom: it.uom,
                    product_node_name: it.product_node_name,
                    process_step_name: it.process_step_name,
                    priority_tier: it.priority_tier,
                    baseline_qty: Number(it.total_project_qty || it.allocated_wave_qty || 0),
                    allocated_wave_qty: Number(it.allocated_wave_qty || 0),
                    unit_price: Number(it.unit_price || 0),
                    subtotal_cost:
                      Number(it.allocated_wave_qty || 0) *
                      Number(it.unit_price || 0),
                    target_order_date: w.target_order_date,
                    target_arrival_date: w.target_arrival_date,
                    feasible_delivery_date:
                      it.feasible_delivery_date || w.feasible_arrival_date,
                    expected_delivery_date:
                      it.feasible_delivery_date ||
                      w.feasible_arrival_date ||
                      w.target_arrival_date,
                    delay_gap_days: Number(it.delay_gap_days || 0),
                    is_expedite_required: Boolean(it.is_expedite_required),
                    lot_sizing_policy: normalizeLotSizingPolicy(it.lot_sizing_policy),
                    station_need_date:
                      it.station_need_date || w.production_need_date,
                    preferred_supplier_id: it.preferred_supplier_id,
                    preferred_supplier_name: it.preferred_supplier_name,
                    po_number: resolvedPoNum,
                    po_status: resolvedPoStatus,
                    line_status: lineStatus,
                  };
                }),
              );

              // Build Consolidated Master PR Lines grouped by (item_id, expected_delivery_date, preferred_supplier_id)
              const consolidatedMap = new Map<string, any>();
              for (const line of prLines) {
                const cKey = `${line.item_id}__${line.expected_delivery_date || ""}__${line.preferred_supplier_id || "UNASSIGNED"}`;
                const existing = consolidatedMap.get(cKey);
                if (!existing) {
                  consolidatedMap.set(cKey, {
                    consolidated_key: cKey,
                    pr_item_id: line.pr_item_id,
                    pr_id: line.pr_id,
                    pr_number: line.pr_number,
                    item_id: line.item_id,
                    item_code: line.item_code,
                    item_name: line.item_name,
                    dimension: line.dimension,
                    spec: line.spec,
                    uom: line.uom,
                    total_qty: Number(line.allocated_wave_qty || 0),
                    unit_price: Number(line.unit_price || 0),
                    subtotal_cost: Number(line.subtotal_cost || 0),
                    expected_delivery_date: line.expected_delivery_date,
                    target_arrival_date: line.target_arrival_date,
                    station_need_date: line.station_need_date,
                    delay_gap_days: Number(line.delay_gap_days || 0),
                    is_expedite_required: Boolean(line.is_expedite_required),
                    lot_sizing_policy: line.lot_sizing_policy,
                    preferred_supplier_id: line.preferred_supplier_id,
                    preferred_supplier_name: line.preferred_supplier_name,
                    po_number: line.po_number,
                    po_status: line.po_status,
                    line_status: line.line_status,
                    wave_numbers: [line.wave_number],
                    source_allocations: [
                      {
                        plan_item_id: line.plan_item_id,
                        wave_number: line.wave_number,
                        station_focus: line.station_focus,
                        product_node_name: line.product_node_name,
                        qty: line.allocated_wave_qty,
                        station_need_date: line.station_need_date,
                      },
                    ],
                  });
                } else {
                  existing.total_qty = Number(
                    (existing.total_qty + Number(line.allocated_wave_qty || 0)).toFixed(4),
                  );
                  existing.subtotal_cost = Number(
                    (existing.subtotal_cost + Number(line.subtotal_cost || 0)).toFixed(2),
                  );
                  if (line.station_need_date && (!existing.station_need_date || line.station_need_date < existing.station_need_date)) {
                    existing.station_need_date = line.station_need_date;
                  }
                  existing.delay_gap_days = Math.max(
                    existing.delay_gap_days,
                    Number(line.delay_gap_days || 0),
                  );
                  existing.is_expedite_required =
                    existing.is_expedite_required || Boolean(line.is_expedite_required);
                  if (!existing.wave_numbers.includes(line.wave_number)) {
                    existing.wave_numbers.push(line.wave_number);
                  }
                  existing.source_allocations.push({
                    plan_item_id: line.plan_item_id,
                    wave_number: line.wave_number,
                    station_focus: line.station_focus,
                    product_node_name: line.product_node_name,
                    qty: line.allocated_wave_qty,
                    station_need_date: line.station_need_date,
                  });
                }
              }
              const consolidatedPrLines = Array.from(consolidatedMap.values());

              // 2. Build Initial BOM/PR vs. Wave-Split Quantity Reconciliation Matrix
              const reconMap = new Map<
                string,
                {
                  item_key: string;
                  item_id: string;
                  item_code: string;
                  item_name: string;
                  uom: string;
                  unit_price: number;
                  product_node_name: string | null;
                  process_step_name: string;
                  priority_tier: string;
                  baseline_required_qty: number;
                  total_allocated_qty: number;
                  variance_qty: number;
                  reconciliation_status:
                    | "BALANCED"
                    | "UNDER_ALLOCATED"
                    | "OVER_ALLOCATED";
                  wave_splits: {
                    wave_number: number;
                    wave_id: string;
                    station_focus: string;
                    target_arrival_date: string;
                    allocated_qty: number;
                    pr_item_id: string | null;
                    line_status: string;
                  }[];
                }
              >();

              for (const line of prLines) {
                const key = String(line.item_code || line.item_id);
                const existing = reconMap.get(key);
                if (!existing) {
                  reconMap.set(key, {
                    item_key: key,
                    item_id: line.item_id,
                    item_code: line.item_code,
                    item_name: line.item_name,
                    uom: line.uom,
                    unit_price: line.unit_price,
                    product_node_name: line.product_node_name || null,
                    process_step_name: line.process_step_name,
                    priority_tier: line.priority_tier,
                    baseline_required_qty: Number(line.baseline_qty || 0),
                    total_allocated_qty: Number(line.allocated_wave_qty || 0),
                    variance_qty: 0,
                    reconciliation_status: "BALANCED",
                    wave_splits: [
                      {
                        wave_number: line.wave_number,
                        wave_id: line.wave_id,
                        station_focus: line.station_focus,
                        target_arrival_date: line.expected_delivery_date,
                        allocated_qty: Number(line.allocated_wave_qty || 0),
                        pr_item_id: line.pr_item_id,
                        line_status: line.line_status,
                      },
                    ],
                  });
                } else {
                  existing.baseline_required_qty = Math.max(
                    existing.baseline_required_qty,
                    Number(line.baseline_qty || 0),
                  );
                  existing.total_allocated_qty = Number(
                    (
                      existing.total_allocated_qty +
                      Number(line.allocated_wave_qty || 0)
                    ).toFixed(4),
                  );
                  existing.wave_splits.push({
                    wave_number: line.wave_number,
                    wave_id: line.wave_id,
                    station_focus: line.station_focus,
                    target_arrival_date: line.expected_delivery_date,
                    allocated_qty: Number(line.allocated_wave_qty || 0),
                    pr_item_id: line.pr_item_id,
                    line_status: line.line_status,
                  });
                }
              }

              const reconciliationMatrix = Array.from(reconMap.values()).map(
                (row) => {
                  const variance = Number(
                    (
                      row.total_allocated_qty - row.baseline_required_qty
                    ).toFixed(4),
                  );
                  const status:
                    | "BALANCED"
                    | "UNDER_ALLOCATED"
                    | "OVER_ALLOCATED" =
                    Math.abs(variance) <= 0.001
                      ? "BALANCED"
                      : variance < -0.001
                        ? "UNDER_ALLOCATED"
                        : "OVER_ALLOCATED";
                  return {
                    ...row,
                    variance_qty: variance,
                    reconciliation_status: status,
                  };
                },
              );

              const masterPrSummary = {
                master_pr_id: masterPrRow?.id || null,
                master_pr_number: masterPrRow?.pr_number || null,
                master_pr_title:
                  masterPrRow?.title ||
                  `Master Procurement PR — ${plan.project_name || plan.project_id} (${plan.plan_code})`,
                master_pr_status:
                  syncedWavesCount === 0 && !plan.master_pr_id
                    ? "UNSYNCED"
                    : String(masterPrRow?.status || "DRAFTED").toUpperCase(),
                master_pr_requester:
                  masterPrRow?.requester_name || plan.created_by || "PPIC Planner",
                master_pr_department:
                  masterPrRow?.department || "PPIC / Procurement Plan",
                master_pr_created_at:
                  masterPrRow?.created_at || plan.created_at,
                master_pr_notes: masterPrRow?.notes || plan.notes || "",
                synced_waves_count: syncedWavesCount,
                total_waves_count: wavesWithItems.length,
                total_pr_lines: prLines.length,
                consolidated_lines_count: consolidatedPrLines.length,
                expedite_lines_count: prLines.filter(
                  (l) => l.is_expedite_required || Number(l.delay_gap_days || 0) > 0,
                ).length,
                authorized_lines_count: prLines.filter(
                  (l) =>
                    l.line_status === "PR_AUTHORIZED" ||
                    l.line_status === "PO_LINKED" ||
                    l.line_status === "GRN_RECEIVED",
                ).length,
                po_linked_lines_count: prLines.filter(
                  (l) =>
                    l.line_status === "PO_LINKED" ||
                    l.line_status === "GRN_RECEIVED",
                ).length,
                pr_lines: prLines,
                consolidated_pr_lines: consolidatedPrLines,
              };

              return {
                master_pr_summary: masterPrSummary,
                reconciliation_matrix: reconciliationMatrix,
              };
            })(),
            waves: wavesWithItems,
          };
        });

        res.json(enriched);
      } catch (error: any) {
        console.error("Failed to list procurement plans:", error);
        res.status(500).json({ error: "Failed to list procurement plans" });
      }
    },
  );

  // 5i. Get End-to-End WOT Partial Delivery & Customer Invoicing Value Chain
  purchasingRouter.get(
    "/api/purchasing/procurement-plans/:planId/partial-delivery-chain",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;

        const plan = db
          .prepare(
            `SELECT p.*,
                    prj.name as project_title,
                    prj.customer as project_customer_name,
                    COALESCE(q.customer_id, c.id) as customer_id,
                    COALESCE(q.grand_total, q.amount, 0) as project_contract_value,
                    COALESCE(c.name, prj.customer) as customer_name,
                    c.address as customer_address
             FROM procurement_plans p
             LEFT JOIN projects prj ON p.project_id = prj.id
             LEFT JOIN quotations q ON prj.quotation_id = q.id
             LEFT JOIN customers c ON (q.customer_id = c.id OR LOWER(TRIM(c.name)) = LOWER(TRIM(prj.customer)))
             WHERE p.id = ?
             LIMIT 1`,
          )
          .get(planId) as any;

        if (!plan) {
          return res.status(404).json({ error: "Procurement Plan not found" });
        }

        quarantineLegacyWaveDeliveries();

        const waves = db
          .prepare(
            `SELECT w.*,
                    fgr.fgr_number as live_fgr_number, fgr.quantity as fgr_qty, fgr.status as fgr_status, fgr.created_at as fgr_created_at,
                    dn.dn_number as live_dn_number, dn.status as dn_status, dn.delivered_at as dn_delivered_at, dn.invoiced_at as dn_invoiced_at,
                    COALESCE(dn.is_legacy_quarantined, 0) as dn_is_legacy_quarantined,
                    dn.legacy_audit_status as dn_legacy_audit_status,
                    ci.ci_number as live_ci_number, ci.amount as ci_amount, ci.grand_total as ci_grand_total, ci.status as ci_status, ci.billing_mode as ci_billing_mode
             FROM procurement_plan_waves w
             LEFT JOIN finish_good_records fgr ON w.fgr_id = fgr.id
             LEFT JOIN delivery_notes dn ON w.linked_dn_id = dn.id
             LEFT JOIN commercial_invoices ci ON w.linked_ci_id = ci.id
             WHERE w.plan_id = ?
             ORDER BY w.wave_number ASC`,
          )
          .all(planId) as any[];

        const wotHeader = db
          .prepare(
            `SELECT wo.id, wo.wo_number as wot_number, wo.status
             FROM work_orders wo
             WHERE wo.project_id = ?
             ORDER BY wo.created_at DESC LIMIT 1`,
          )
          .get(plan.project_id) as any;

        const wotLots = db
          .prepare(
            `SELECT id, lot_number, ('LOT-' || lot_number) as lot_code, target_qty,
                    CASE WHEN UPPER(COALESCE(status, '')) = 'COMPLETED' THEN target_qty ELSE 0 END as completed_qty,
                    status, 1 as current_step_seq
             FROM production_lots
             WHERE project_id = ?
             ORDER BY lot_number ASC`,
          )
          .all(plan.project_id) as any[];

        let shippableWots: any[] = [];
        try {
          shippableWots = getShippableWotsForProject(plan.project_id);
        } catch {
          shippableWots = [];
        }

        const totalWaves = Math.max(1, waves.length);
        const contractValue = Number(plan.project_contract_value || 0);

        const enrichedWaves = waves.map((w, idx) => {
          const batchRatio =
            Number(w.wot_batch_ratio || 0) > 0
              ? Number(w.wot_batch_ratio)
              : 1 / totalWaves;
          const waveContractShare = contractValue > 0 ? Math.round(contractValue * batchRatio) : 0;
          const fgLotQty =
            Number(w.target_fg_lot_qty) > 0
              ? Number(w.target_fg_lot_qty)
              : Math.max(
                  1,
                  Math.round(
                    Number(plan.master_lot_size || 10) *
                      Number(plan.wot_lots_per_wave || 1),
                  ),
                );
          const fgDeliveryDate =
            w.target_fg_delivery_date ||
            addDaysIso(
              w.production_need_date || w.target_arrival_date,
              3,
            );

          let stage: "MATERIAL_WAVE" | "FG_RELEASED" | "DO_DELIVERED" | "INVOICED" =
            "MATERIAL_WAVE";
          if (w.linked_ci_id || w.live_ci_number) {
            stage = "INVOICED";
          } else if (w.linked_dn_id || w.live_dn_number) {
            stage = "DO_DELIVERED";
          } else if (w.fgr_id || w.live_fgr_number || w.fg_delivery_status === "FG_READY") {
            stage = "FG_RELEASED";
          }

          return {
            wave_id: w.id,
            wave_number: w.wave_number,
            wave_name: w.wave_name,
            station_focus: w.station_focus,
            wot_lot_range: w.wot_lot_range || `Lot Batch #${idx + 1}`,
            wot_batch_ratio: batchRatio,
            material_status: w.status,
            target_order_date: w.target_order_date,
            target_arrival_date: w.target_arrival_date,
            production_need_date: w.production_need_date,
            target_fg_delivery_date: fgDeliveryDate,
            target_fg_lot_qty: fgLotQty,
            estimated_material_cost: Number(w.estimated_cost || 0),
            estimated_billing_value: waveContractShare,
            stage,
            fg_delivery_status: w.fg_delivery_status || "SCHEDULED",
            fgr_id: w.fgr_id || null,
            fgr_number: w.live_fgr_number || w.fgr_number || null,
            fgr_qty: Number(w.fgr_qty || fgLotQty),
            fgr_status: w.fgr_status || null,
            fgr_created_at: w.fgr_created_at || null,
            linked_dn_id: w.linked_dn_id || null,
            linked_dn_number: w.live_dn_number || w.linked_dn_number || null,
            dn_status: w.dn_status || null,
            dn_delivered_at: w.dn_delivered_at || null,
            dn_is_legacy_quarantined: Boolean(w.dn_is_legacy_quarantined),
            dn_legacy_audit_status: w.dn_legacy_audit_status || null,
            linked_ci_id: w.linked_ci_id || null,
            linked_ci_number: w.live_ci_number || w.linked_ci_number || null,
            ci_amount: Number(w.ci_grand_total || w.ci_amount || 0),
            ci_status: w.ci_status || null,
            ci_billing_mode: w.ci_billing_mode || null,
          };
        });

        const summary = {
          total_waves: enrichedWaves.length,
          fg_released_waves: enrichedWaves.filter((w) => w.stage !== "MATERIAL_WAVE").length,
          do_delivered_waves: enrichedWaves.filter(
            (w) => w.stage === "DO_DELIVERED" || w.stage === "INVOICED",
          ).length,
          invoiced_waves: enrichedWaves.filter((w) => w.stage === "INVOICED").length,
          ready_for_consolidated_invoice_count: enrichedWaves.filter(
            (w) =>
              w.stage === "DO_DELIVERED" &&
              !w.linked_ci_id &&
              !w.dn_is_legacy_quarantined &&
              ["IN_DELIVERY", "DELIVERED", "PARTIAL_ACCEPTED"].includes(String(w.dn_status || "").toUpperCase()),
          ).length,
          legacy_quarantined_count: enrichedWaves.filter((w) => w.dn_is_legacy_quarantined).length,
          total_fg_units_planned: enrichedWaves.reduce(
            (s, w) => s + Number(w.target_fg_lot_qty || 0),
            0,
          ),
          total_fg_units_delivered: enrichedWaves
            .filter((w) => w.stage === "DO_DELIVERED" || w.stage === "INVOICED")
            .reduce((s, w) => s + Number(w.fgr_qty || w.target_fg_lot_qty || 0), 0),
          total_project_contract_value: contractValue,
          total_invoiced_value: enrichedWaves
            .filter((w) => w.stage === "INVOICED")
            .reduce((s, w) => s + Number(w.ci_amount || w.estimated_billing_value || 0), 0),
        };

        res.json({
          plan_id: plan.id,
          plan_code: plan.plan_code,
          project_id: plan.project_id,
          project_name: plan.project_name || plan.project_title || plan.project_id,
          customer_id: plan.customer_id || null,
          customer_name: plan.customer_name || "Unassigned Customer",
          spk_number: plan.spk_number || null,
          master_pr_id: plan.master_pr_id || null,
          master_pr_number: plan.master_pr_number || null,
          wot_header: wotHeader || null,
          wot_lots: wotLots,
          shippable_wots: shippableWots,
          summary,
          waves: enrichedWaves,
        });
      } catch (error: any) {
        console.error("Failed to fetch partial delivery chain:", error);
        res.status(500).json({
          error: error.message || "Failed to fetch partial delivery chain",
        });
      }
    },
  );

  // 5j. Release WOT Lot Batch to Finished Goods (FG_READY) for Partial Delivery

  // 8. Get Cross-Module Project Procurement & Setup Master Sync Status
  purchasingRouter.get(
    "/api/purchasing/procurement-plans/project-status/:projectId",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const projectId = String(req.params.projectId || "");
        if (!projectId) {
          return res.status(400).json({ error: "projectId is required" });
        }

        const { project, masterSchedule, bopSteps, stationClusters, items } =
          resolveProjectManufacturingContext(projectId);
        const actualProjectId = project.id || projectId;
        const todayIso = new Date().toISOString().split("T")[0];

        let activePlan = db
          .prepare(
            `SELECT * FROM procurement_plans
             WHERE (project_id = ? OR spk_number = ?)
               AND status != 'ARCHIVED'
             ORDER BY created_at DESC
             LIMIT 1`,
          )
          .get(
            actualProjectId,
            project.resolved_spk_number || project.spk_number || actualProjectId,
          ) as any;

        let waves: any[] = [];
        let planItems: any[] = [];
        if (activePlan) {
          const preWaves = db
            .prepare(
              `SELECT id, status FROM procurement_plan_waves WHERE plan_id = ?`,
            )
            .all(activePlan.id) as { id: string; status: string }[];
          for (const pw of preWaves) {
            if (pw.status !== "PLANNED") {
              reconcileWaveAndPlanLifecycleByWaveId(pw.id);
            }
          }

          activePlan = db
            .prepare("SELECT * FROM procurement_plans WHERE id = ?")
            .get(activePlan.id) as any;

          waves = db
            .prepare(
              `SELECT * FROM procurement_plan_waves
               WHERE plan_id = ?
               ORDER BY wave_number ASC`,
            )
            .all(activePlan.id) as any[];
          planItems = db
            .prepare(
              `SELECT * FROM procurement_plan_items
               WHERE plan_id = ?
               ORDER BY wave_number ASC, step_sequence ASC`,
            )
            .all(activePlan.id) as any[];
        }

        const wave1Raw = waves[0] || null;
        const wave1Items = wave1Raw
          ? planItems.filter((it) => it.wave_id === wave1Raw.id)
          : [];
        const wave1MaxLeadTime =
          wave1Items.length > 0
            ? wave1Items.reduce(
                (m, it) => Math.max(m, Number(it.lead_time_days || 4)),
                4,
              )
            : items.reduce(
                (m, it) => Math.max(m, Number(it.lead_time_days || 4)),
                4,
              );

        const bufferDays = Number(activePlan?.lead_time_buffer_days || 3);
        const earliestFeasibleArrivalDate = addDaysIso(
          todayIso,
          wave1MaxLeadTime,
        );
        const earliestFeasibleNeedDate = addDaysIso(
          earliestFeasibleArrivalDate,
          bufferDays,
        );

        const wave1 = wave1Raw
          ? {
              id: wave1Raw.id,
              wave_number: wave1Raw.wave_number,
              wave_name: wave1Raw.wave_name,
              station_focus: wave1Raw.station_focus,
              wot_lot_range: wave1Raw.wot_lot_range || null,
              priority_focus: normalizePriorityTier(wave1Raw.priority_focus),
              status: wave1Raw.status,
              target_order_date: wave1Raw.target_order_date,
              target_arrival_date: wave1Raw.target_arrival_date,
              production_need_date: wave1Raw.production_need_date,
              generated_po_number: wave1Raw.generated_po_number || null,
              is_grn_received: wave1Raw.status === "GRN_RECEIVED",
              is_expedite_required:
                wave1Raw.status === "PLANNED" &&
                wave1Raw.target_order_date < todayIso,
            }
          : null;

        const executedWavesCount = waves.filter(
          (w) => w.status !== "PLANNED",
        ).length;

        const masterStartDate = masterSchedule.master_start_date;
        const masterEndDate = masterSchedule.master_end_date;

        const isHorizonDrifted = Boolean(
          activePlan &&
            masterStartDate &&
            wave1 &&
            wave1.status === "PLANNED" &&
            String(wave1.production_need_date).slice(0, 10) !==
              String(masterStartDate).slice(0, 10),
        );

        res.json({
          ok: true,
          project_id: actualProjectId,
          project_name: project.name || actualProjectId,
          spk_number:
            project.resolved_spk_number || project.spk_number || null,
          is_master_set: Boolean(project.is_master_set),
          bop_status: project.bop_status || "PENDING",
          master_start_date: masterStartDate,
          master_end_date: masterEndDate,
          target_order_qty: masterSchedule.target_order_qty,
          master_lot_size: masterSchedule.master_lot_size,
          total_wot_lots: masterSchedule.total_wot_lots,
          bop_steps_count: bopSteps.length,
          station_clusters_count: stationClusters.length,
          has_active_plan: Boolean(activePlan),
          plan_id: activePlan?.id || null,
          plan_code: activePlan?.plan_code || null,
          plan_status: activePlan?.status || null,
          strategy_mode: activePlan
            ? normalizeStrategyMode(activePlan.strategy_mode)
            : null,
          total_waves: activePlan
            ? Number(activePlan.total_waves || waves.length)
            : 0,
          executed_waves_count: executedWavesCount,
          wave_interval_days: activePlan
            ? Number(activePlan.wave_interval_days || 0)
            : 0,
          lead_time_buffer_days: bufferDays,
          total_estimated_budget: activePlan
            ? Number(activePlan.total_estimated_budget || 0)
            : items.reduce((s, it) => s + it.qty * it.unit_price, 0),
          wave1,
          is_wave1_grn_received: Boolean(wave1?.is_grn_received),
          pending_pr_items_count: items.length,
          max_lead_time_days: wave1MaxLeadTime,
          earliest_feasible_arrival_date: earliestFeasibleArrivalDate,
          earliest_feasible_need_date: earliestFeasibleNeedDate,
          is_horizon_drifted: isHorizonDrifted,
        });
      } catch (error: any) {
        console.error(
          "Failed to fetch project procurement sync status:",
          error,
        );
        res.status(500).json({
          error: "Failed to fetch project procurement sync status",
          details: error.message,
        });
      }
    },
  );

  // 10. Material-View Wave Gantt Pivot Endpoint (supports ?supplierId=...&q=...)
  purchasingRouter.get(
    "/api/purchasing/procurement-plans/:planId/gantt-by-material",
    requireRole(PROCUREMENT_PLAN_ROLES),
    (req, res) => {
      try {
        ensureProcurementPlanSchema();
        const { planId } = req.params;
        const supplierIdFilter = String(req.query.supplierId || "").trim();
        const searchQuery = String(req.query.q || "")
          .trim()
          .toLowerCase();

        const plan = db
          .prepare("SELECT * FROM procurement_plans WHERE id = ?")
          .get(planId) as any;
        if (!plan) {
          return res.status(404).json({ error: "Procurement plan not found" });
        }

        const waves = db
          .prepare(
            `SELECT * FROM procurement_plan_waves
             WHERE plan_id = ?
             ORDER BY wave_number ASC`,
          )
          .all(planId) as any[];

        const waveById = new Map<string, any>();
        waves.forEach((w) => waveById.set(w.id, w));

        const items = db
          .prepare(
            `SELECT pi.*,
                    COALESCE(i.uom_class, 'CONTINUOUS') as item_uom_class,
                    COALESCE(s.name, pi.preferred_supplier_name) as resolved_supplier_name
             FROM procurement_plan_items pi
             LEFT JOIN items i ON i.id = pi.item_id
             LEFT JOIN suppliers s ON s.id = pi.preferred_supplier_id
             WHERE pi.plan_id = ?
             ORDER BY pi.item_code ASC, pi.station_need_date ASC`,
          )
          .all(planId) as any[];

        const materialsMap = new Map<string, any>();
        const suppliersMap = new Map<string, { id: string; name: string }>();

        for (const it of items) {
          const supId = it.preferred_supplier_id
            ? String(it.preferred_supplier_id)
            : "";
          const supName =
            it.resolved_supplier_name ||
            it.preferred_supplier_name ||
            "Unassigned Supplier";
          if (supId) {
            suppliersMap.set(supId, { id: supId, name: supName });
          }

          if (supplierIdFilter && supId !== supplierIdFilter) {
            continue;
          }

          if (searchQuery) {
            const hay =
              `${it.item_code || ""} ${it.item_name || ""} ${supName} ${it.station_code || ""} ${it.process_step_name || ""}`.toLowerCase();
            if (!hay.includes(searchQuery)) continue;
          }

          const matKey = String(it.item_id || it.item_code || it.item_name || it.id);
          const wave = waveById.get(it.wave_id);
          const qty = Number(it.allocated_wave_qty || 0);
          const unitPrice = Number(it.unit_price || 0);
          const isRfq = Boolean(it.is_rfq) || unitPrice <= 0;
          const subtotal = isRfq
            ? 0
            : Number(it.subtotal_cost ?? qty * unitPrice);

          if (!materialsMap.has(matKey)) {
            materialsMap.set(matKey, {
              material_key: matKey,
              item_id: it.item_id || null,
              item_code: it.item_code || "",
              item_name: it.item_name || "",
              uom: it.uom || "pcs",
              uom_class: it.item_uom_class || "CONTINUOUS",
              supplier_id: supId || null,
              supplier_name: supName,
              lead_time_days: Math.max(1, Number(it.lead_time_days || 4)),
              unit_price: isRfq ? 0 : unitPrice,
              is_rfq: isRfq,
              price_source:
                it.price_source ||
                (isRfq ? "RFQ_UNPRICED" : "SUPPLIER_PRICE_MATRIX"),
              total_qty: 0,
              total_cost: 0,
              wave_segments: [],
            });
          }

          const row = materialsMap.get(matKey);
          row.total_qty = Number((row.total_qty + qty).toFixed(4));
          row.total_cost = Number((row.total_cost + subtotal).toFixed(2));
          if (isRfq) {
            row.is_rfq = true;
            row.price_source = "RFQ_UNPRICED";
          }

          row.wave_segments.push({
            plan_item_id: it.id,
            wave_id: it.wave_id,
            wave_number: Number(wave?.wave_number || 1),
            wave_status: wave?.status || "PLANNED",
            target_order_date:
              it.target_order_date || wave?.target_order_date || null,
            target_arrival_date: wave?.target_arrival_date || null,
            qc_ready_date: it.qc_ready_date || wave?.qc_ready_date || null,
            production_need_date:
              it.station_need_date || wave?.production_need_date || null,
            qty,
            uom: it.uom || row.uom,
            unit_price: isRfq ? 0 : unitPrice,
            subtotal_cost: subtotal,
            is_rfq: isRfq,
            station_code: it.station_code || wave?.station_focus || "",
            process_step_name:
              it.process_step_name || wave?.bop_process_summary || "",
            supplier_id: supId || null,
            supplier_name: supName,
            lead_time_days: Math.max(1, Number(it.lead_time_days || 4)),
          });
        }

        const materials = Array.from(materialsMap.values()).map((mat) => ({
          ...mat,
          wave_segments: mat.wave_segments.sort(
            (a: any, b: any) => a.wave_number - b.wave_number,
          ),
        }));

        res.json({
          ok: true,
          plan_id: plan.id,
          plan_code: plan.plan_code,
          total_materials: materials.length,
          rfq_materials_count: materials.filter((m) => m.is_rfq).length,
          suppliers: Array.from(suppliersMap.values()).sort((a, b) =>
            a.name.localeCompare(b.name),
          ),
          materials,
        });
      } catch (error: any) {
        console.error("Failed to fetch material Gantt view:", error);
        res.status(500).json({
          error: "Failed to fetch material Gantt view",
          details: error.message,
        });
      }
    },
  );
}
