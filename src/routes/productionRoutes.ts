import { Router } from "express";
import { ndpRouter } from "./production/ndpRoutes.ts";
import { manpowerRouter } from "./production/manpowerRoutes.ts";
import { planningRouter } from "./production/planningRoutes.ts";
import { bopRouter } from "./production/bopRoutes.ts";
import { analyticsRouter } from "./production/analyticsRoutes.ts";
import { executionRouter } from "./production/executionRoutes.ts";
import { commandCenterRouter } from "./production/commandCenterRoutes.ts";
import { overtimeWorkOrderRouter } from "./production/overtimeWorkOrderRoutes.ts";

export const router = Router();

router.use(ndpRouter);
router.use(manpowerRouter);
router.use(planningRouter);
router.use(bopRouter);
router.use(analyticsRouter);
router.use(executionRouter);
router.use(commandCenterRouter);
router.use(overtimeWorkOrderRouter);
