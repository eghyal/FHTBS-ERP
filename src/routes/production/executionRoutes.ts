import { Router } from "express";
import { cuttingRouter, evaluateProjectScmSupplyGate, backflushBomConsumptionForUnits } from "./cuttingRoutes.ts";
import { assemblyRouter, resolveStepStationKey, runStationAutoOrchestration } from "./assemblyRoutes.ts";
import { qcRouter } from "./qcRoutes.ts";
import { oeeRouter } from "./oeeRoutes.ts";
import { terminalDailyRecordRouter } from "./terminalDailyRecordRoutes.ts";

export const executionRouter = Router();

// Mount modularized production execution sub-routers (Cutting/Material Prep, Assembly/WOT, QC/FGR, OEE/Capacity, Floor Daily Record)
executionRouter.use(cuttingRouter);
executionRouter.use(assemblyRouter);
executionRouter.use(qcRouter);
executionRouter.use(oeeRouter);
executionRouter.use(terminalDailyRecordRouter);

export {
  cuttingRouter,
  assemblyRouter,
  qcRouter,
  oeeRouter,
  terminalDailyRecordRouter,
  evaluateProjectScmSupplyGate,
  backflushBomConsumptionForUnits,
  resolveStepStationKey,
  runStationAutoOrchestration,
};
