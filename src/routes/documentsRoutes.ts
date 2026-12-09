import { Router } from "express";
import {
  initWorkspaceTable,
  generateNextDocumentCode,
  resolveRoleAndDept,
  extractRoutingFromContent,
} from "./documentRouteHelpers.ts";
import { documentCrudRouter } from "./documents/documentCrudRoutes.ts";
import { documentWorkflowExportRouter } from "./documents/documentWorkflowExportRoutes.ts";

export { generateNextDocumentCode, resolveRoleAndDept, extractRoutingFromContent };

export const workspaceDocumentsRouter = Router();

initWorkspaceTable();

workspaceDocumentsRouter.use(documentCrudRouter);
workspaceDocumentsRouter.use(documentWorkflowExportRouter);

export default workspaceDocumentsRouter;
