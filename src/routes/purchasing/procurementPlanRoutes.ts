import { Router } from "express";
import {
  ensureProcurementPlanSchema,
  reconcileWaveAndPlanLifecycleByWaveId,
  reconcileWaveAndPlanLifecycleByPo,
  rollbackPrItemsForPlanOrWave,
  syncPlanWavesWithMasterDatesByPlanId,
  syncProjectPlannedWavesWithMasterDates,
  type ManufacturingStrategyMode,
  type ManufacturingPriorityTier,
} from "../../services/procurementPlanEngineService.ts";
import { registerProcurementPlanQueryRoutes } from "./procurementPlanQueryRoutes.ts";
import { registerProcurementPlanMutationRoutes } from "./procurementPlanMutationRoutes.ts";

export {
  ensureProcurementPlanSchema,
  reconcileWaveAndPlanLifecycleByWaveId,
  reconcileWaveAndPlanLifecycleByPo,
  rollbackPrItemsForPlanOrWave,
  syncPlanWavesWithMasterDatesByPlanId,
  syncProjectPlannedWavesWithMasterDates,
  type ManufacturingStrategyMode,
  type ManufacturingPriorityTier,
};

export function registerProcurementPlanRoutes(purchasingRouter: Router) {
  ensureProcurementPlanSchema();
  registerProcurementPlanQueryRoutes(purchasingRouter);
  registerProcurementPlanMutationRoutes(purchasingRouter);
}
