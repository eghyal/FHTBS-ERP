import { Router } from "express";
import { cuttingRouter, evaluateProjectScmSupplyGate, backflushBomConsumptionForUnits } from "./cuttingRoutes.ts";
import { assemblyRouter, resolveStepStationKey, runStationAutoOrchestration } from "./assemblyRoutes.ts";
import { qcRouter } from "./qcRoutes.ts";
import { oeeRouter } from "./oeeRoutes.ts";
import { terminalDailyRecordRouter } from "./terminalDailyRecordRoutes.ts";
import { checklistRouter } from "./checklistRoutes.ts";

export const executionRouter = Router();

// Mount modularized production execution sub-routers (Cutting/Material Prep, Assembly/WOT, QC/FGR, OEE/Capacity, Floor Daily Record, SPV Checklists)
executionRouter.use(cuttingRouter);
executionRouter.use(assemblyRouter);
executionRouter.use(qcRouter);
executionRouter.use(oeeRouter);
executionRouter.use(terminalDailyRecordRouter);
executionRouter.use(checklistRouter);

export {
  cuttingRouter,
  assemblyRouter,
  qcRouter,
  oeeRouter,
  terminalDailyRecordRouter,
  checklistRouter,
  evaluateProjectScmSupplyGate,
  backflushBomConsumptionForUnits,
  resolveStepStationKey,
  runStationAutoOrchestration,
};
