import { Router } from "express";
import { financePayrollsPayablesRouter } from "./finance/financePayrollsPayablesRoutes.ts";
import { financeLedgerPeriodsRouter } from "./finance/financeLedgerPeriodsRoutes.ts";
import { financeOpexRouter } from "./finance/financeOpexRoutes.ts";

export const router = Router();

router.use(financePayrollsPayablesRouter);
router.use(financeLedgerPeriodsRouter);
router.use(financeOpexRouter);
