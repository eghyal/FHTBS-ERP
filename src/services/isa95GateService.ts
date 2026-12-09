import type Database from "better-sqlite3";
import { calculateFinancialBreakdown, type TaxScheme } from "./financialCalculationService.ts";

export interface GateCheckResult {
  allowed: boolean;
  code?: string;
  error?: string;
  details?: Record<string, any>;
}

export interface ThreeWayMatchSummary {
  po_id: string;
  po_number: string;
  po_status: string;
  ordered_dpp: number;
  po_target_total: number;
  qc_passed_dpp: number;
  qc_passed_gross_total: number;
  intaken_dpp: number;
  intaken_payable_total: number;
  pending_putaway_dpp: number;
  pending_iqc_grn_count: number;
  pending_putaway_grn_count: number;
  rejected_qty_total: number;
  amount_paid: number;
  remaining_payable: number;
  bill_verified: boolean;
  vendor_invoice_number: string | null;
  vendor_invoice_amount: number | null;
  three_way_match_status:
    | "PAID"
    | "VERIFIED"
    | "READY_TO_VERIFY"
    | "AWAITING_PUTAWAY"
    | "AWAITING_IQC"
    | "AWAITING_GRN";
}

export interface Isa95GateStageReport {
  gate_id: string;
  stage_number: number;
  level: "ISA-95 L4" | "ISA-95 L3";
  name: string;
  status: "HEALTHY" | "WARNING" | "BLOCKED";
  total_checked: number;
  compliant_count: number;
  exception_count: number;
  summary: string;
  action_path: string;
  exceptions: Array<{
    id: string;
    ref: string;
    label: string;
    reason: string;
  }>;
}

const NON_MFG_PROJECTS = new Set(["GENERAL", "CONSUMABLE", "TRANSPORTATION", "OTHERS"]);

/**
 * GATE 2 (MRP -> Purchasing):
 * Strictly requires every PR item being converted to a PO to belong to an AUTHORIZED
 * (or PARTIAL_ORDERED) non-archived Purchase Request on an active project, and not already bound to another PO.
 */
export function assertPrAuthorizedForPo(
  db: Database.Database,
  prItemIds: string[],
): GateCheckResult {
  if (!Array.isArray(prItemIds) || prItemIds.length === 0) {
    return {
      allowed: false,
      code: "ISA95_EMPTY_PR_ITEMS",
      error: "HARD STOP (ISA-95 Gate 2): Purchase Order must reference at least one authorized Purchase Request line item.",
    };
  }

  const placeholders = prItemIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT
         pri.id AS pr_item_id,
         pri.po_id,
         pri.qty,
         pr.id AS pr_id,
         pr.pr_number,
         pr.status AS pr_status,
         COALESCE(pr.archived, 0) AS pr_archived,
         pr.project_id,
         p.name AS project_name,
         p.status AS project_status
       FROM pr_items pri
       JOIN purchase_requests pr ON pri.pr_id = pr.id
       LEFT JOIN projects p ON pr.project_id = p.id
       WHERE pri.id IN (${placeholders})`,
    )
    .all(...prItemIds) as any[];

  if (rows.length !== prItemIds.length) {
    return {
      allowed: false,
      code: "ISA95_PR_ITEM_NOT_FOUND",
      error: "HARD STOP (ISA-95 Gate 2): One or more selected PR items do not exist in the Purchase Request registry.",
    };
  }

  const alreadyBound = rows.filter((r) => Boolean(r.po_id));
  if (alreadyBound.length > 0) {
    return {
      allowed: false,
      code: "ISA95_PR_ALREADY_ORDERED",
      error: `HARD STOP (ISA-95 Gate 2): PR item(s) on [${Array.from(new Set(alreadyBound.map((r) => r.pr_number))).join(", ")}] are already bound to another Purchase Order.`,
    };
  }

  const archivedPrs = rows.filter((r) => Number(r.pr_archived) === 1);
  if (archivedPrs.length > 0) {
    return {
      allowed: false,
      code: "ISA95_PR_ARCHIVED",
      error: `HARD STOP (ISA-95 Gate 2): Cannot issue PO from archived PR [${Array.from(new Set(archivedPrs.map((r) => r.pr_number))).join(", ")}].`,
    };
  }

  const allowedStatuses = new Set(["AUTHORIZED", "PARTIAL_ORDERED"]);
  const unauthorized = rows.filter(
    (r) => !allowedStatuses.has(String(r.pr_status || "").toUpperCase()),
  );
  if (unauthorized.length > 0) {
    const list = Array.from(
      new Set(unauthorized.map((r) => `${r.pr_number} (${r.pr_status || "DRAFTED"})`)),
    ).join(", ");
    return {
      allowed: false,
      code: "ISA95_PR_NOT_AUTHORIZED",
      error: `HARD STOP (ISA-95 Gate 2): Purchase Request belum ter-otorisasi. Hanya PR berstatus AUTHORIZED yang dapat dibuatkan PO. Ditolak: ${list}.`,
    };
  }

  const inactiveProjects = rows.filter(
    (r) =>
      r.project_id &&
      !NON_MFG_PROJECTS.has(String(r.project_id).toUpperCase()) &&
      ["CANCELLED", "CLOSED", "FINISHED"].includes(String(r.project_status || "").toUpperCase()),
  );
  if (inactiveProjects.length > 0) {
    const list = Array.from(
      new Set(inactiveProjects.map((r) => `${r.project_name || r.project_id} (${r.project_status})`)),
    ).join(", ");
    return {
      allowed: false,
      code: "ISA95_PROJECT_INACTIVE",
      error: `HARD STOP (ISA-95 Gate 2): Cannot create PO for closed/cancelled project(s): ${list}.`,
    };
  }

  return { allowed: true };
}

/**
 * GATE 3a (Receiving -> IQC Quarantine):
 * Only QA_QC (or FC/ADMIN explicitly certifying IQC) may immediately release a GRN as PASSED/CONDITIONAL/REJECTED.
 * Receiving logged by Purchasing/Warehouse/Other roles automatically enters IQC Quarantine (`iqc_verified = 0`, `PENDING_QC`)
 * until QA/QC inspects and releases the lot in Incoming Material.
 */
export function resolveGrnReceivingDisposition(params: {
  actorRole: string;
  requestedStatus?: string;
  qcCertified?: boolean;
  items: Array<{
    item_id: string;
    qty_received?: number;
    qty_passed?: number;
    qty_rejected?: number;
  }>;
}): {
  iqcVerified: number;
  dbQcStatus: "PASSED" | "CONDITIONAL" | "REJECTED";
  effectiveDisplayStatus: "PENDING_QC" | "PASSED" | "CONDITIONAL" | "REJECTED";
  normalizedItems: Array<{
    item_id: string;
    qty_received: number;
    qty_passed: number;
    qty_rejected: number;
  }>;
} {
  const roleUpper = String(params.actorRole || "").trim().toUpperCase();
  const isQcAuthority =
    roleUpper === "QA_QC" ||
    (["FC", "ADMIN", "SUPERADMIN", "GOD_MODE"].includes(roleUpper) && params.qcCertified !== false);

  const reqStatus = String(params.requestedStatus || "PASSED").trim().toUpperCase();
  const forcePending = reqStatus === "PENDING_QC" || !isQcAuthority;

  if (forcePending) {
    const normalizedItems = (params.items || []).map((item) => ({
      item_id: item.item_id,
      qty_received: Math.max(0, Number(item.qty_received || 0)),
      qty_passed: 0,
      qty_rejected: 0,
    }));

    return {
      iqcVerified: 0,
      // Stored as 'CONDITIONAL' to respect legacy SQLite CHECK constraint while iqc_verified=0 enforces PENDING_QC quarantine
      dbQcStatus: "CONDITIONAL",
      effectiveDisplayStatus: "PENDING_QC",
      normalizedItems,
    };
  }

  let totalDelivered = 0;
  let totalPassed = 0;
  let totalRejected = 0;

  const normalizedItems = (params.items || []).map((item) => {
    const qtyRec = Math.max(0, Number(item.qty_received || 0));
    const qtyRej =
      item.qty_rejected !== undefined && item.qty_rejected !== null
        ? Math.max(0, Math.min(qtyRec, Number(item.qty_rejected || 0)))
        : reqStatus === "REJECTED"
          ? qtyRec
          : 0;
    const qtyPass =
      item.qty_passed !== undefined && item.qty_passed !== null
        ? Math.max(0, Math.min(qtyRec - qtyRej, Number(item.qty_passed)))
        : Math.max(0, qtyRec - qtyRej);

    totalDelivered += qtyRec;
    totalPassed += qtyPass;
    totalRejected += qtyRej;

    return {
      item_id: item.item_id,
      qty_received: qtyRec,
      qty_passed: qtyPass,
      qty_rejected: qtyRej,
    };
  });

  let dbQcStatus: "PASSED" | "CONDITIONAL" | "REJECTED" =
    reqStatus === "REJECTED"
      ? "REJECTED"
      : reqStatus === "CONDITIONAL"
        ? "CONDITIONAL"
        : "PASSED";

  if (totalDelivered > 0) {
    if (totalPassed === 0 && totalRejected > 0) {
      dbQcStatus = "REJECTED";
    } else if (totalPassed > 0 && totalRejected > 0) {
      dbQcStatus = "CONDITIONAL";
    } else if (totalPassed > 0 && totalRejected === 0) {
      dbQcStatus = "PASSED";
    }
  }

  return {
    iqcVerified: 1,
    dbQcStatus,
    effectiveDisplayStatus: dbQcStatus,
    normalizedItems,
  };
}

/**
 * GATE 3b (IQC -> Warehouse Putaway):
 * Strictly blocks Warehouse Intake if GRN is still in PENDING_QC quarantine, REJECTED, or has 0 QC-passed qty.
 */
export function assertGrnEligibleForPutaway(
  grn: any,
  items: any[],
): GateCheckResult {
  if (!grn) {
    return { allowed: false, code: "ISA95_GRN_NOT_FOUND", error: "GRN not found." };
  }
  if (grn.inventory_updated_at) {
    return {
      allowed: false,
      code: "ISA95_GRN_ALREADY_INTAKEN",
      error: `GRN [${grn.id}] has already been intaken into physical inventory.`,
    };
  }
  if (Number(grn.iqc_verified ?? 1) === 0) {
    return {
      allowed: false,
      code: "ISA95_IQC_PENDING",
      error: `HARD STOP (ISA-95 Gate 3 - IQC Quarantine): GRN [${grn.id}] masih berstatus PENDING_QC. Selesaikan inspeksi Incoming Material oleh QA/QC terlebih dahulu sebelum Warehouse Putaway.`,
    };
  }
  const qcUpper = String(grn.qc_status || "").toUpperCase();
  if (qcUpper === "REJECTED") {
    return {
      allowed: false,
      code: "ISA95_IQC_REJECTED",
      error: `HARD STOP (ISA-95 Gate 3 - IQC Rejected): GRN [${grn.id}] ditolak (REJECTED) oleh QA/QC dan tidak boleh masuk stok gudang. Terbitkan replacement GRN.`,
    };
  }
  if (qcUpper !== "PASSED" && qcUpper !== "CONDITIONAL") {
    return {
      allowed: false,
      code: "ISA95_IQC_INVALID_STATUS",
      error: `HARD STOP (ISA-95 Gate 3): Status IQC [${qcUpper || "UNKNOWN"}] tidak valid untuk Warehouse Putaway.`,
    };
  }

  const totalPassed = (items || []).reduce((acc, it) => {
    const passed =
      it.qty_passed !== undefined && it.qty_passed !== null
        ? Number(it.qty_passed)
        : Number(it.qty_received || 0);
    return acc + Math.max(0, passed);
  }, 0);

  if (totalPassed <= 0) {
    return {
      allowed: false,
      code: "ISA95_IQC_ZERO_PASSED",
      error: `HARD STOP (ISA-95 Gate 3): Total kuantitas lolos IQC (qty_passed) pada GRN [${grn.id}] adalah 0. Tidak ada material layak untuk Putaway.`,
    };
  }

  return { allowed: true };
}

/**
 * GATE 5a (Engineering BOM/BOP -> PPIC Master Lock):
 * Requires Authorized BOM, Authorized BOP, and at least one routing step before locking Master Setup.
 */
export function assertProjectReadyForMasterLock(
  db: Database.Database,
  projectId: string,
): GateCheckResult {
  const project = db
    .prepare("SELECT id, name, status, bom_status, bop_status FROM projects WHERE id = ?")
    .get(projectId) as any;

  if (!project) {
    return { allowed: false, code: "ISA95_PROJECT_NOT_FOUND", error: "Project not found." };
  }

  if (["CANCELLED", "CLOSED", "FINISHED"].includes(String(project.status || "").toUpperCase())) {
    return {
      allowed: false,
      code: "ISA95_PROJECT_CLOSED",
      error: `HARD STOP (ISA-95 Gate 5): Cannot lock Master Setup for project in [${project.status}] state.`,
    };
  }

  const bomStatus = String(project.bom_status || "DRAFT").toUpperCase();
  const bopStatus = String(project.bop_status || "DRAFT").toUpperCase();
  const missing: string[] = [];
  if (bomStatus !== "AUTHORIZED") missing.push(`BOM (${bomStatus})`);
  if (bopStatus !== "AUTHORIZED") missing.push(`BOP (${bopStatus})`);

  if (missing.length > 0) {
    return {
      allowed: false,
      code: "ISA95_ENGINEERING_NOT_AUTHORIZED",
      error: `HARD STOP (ISA-95 Gate 1 & 5): Master Data tidak dapat dikunci sebelum dokumen Engineering ter-otorisasi penuh. Belum disetujui: ${missing.join(" & ")}.`,
    };
  }

  const stepRow = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM bill_of_processes WHERE project_id = ? AND COALESCE(UPPER(node_type), 'PROCESS') NOT IN ('PRODUCT', 'START', 'END')",
    )
    .get(projectId) as any;

  if (!stepRow || Number(stepRow.cnt) === 0) {
    return {
      allowed: false,
      code: "ISA95_BOP_EMPTY",
      error: "HARD STOP (ISA-95 Gate 5): No Bill of Process (BOP) routing steps found for this project.",
    };
  }

  return { allowed: true };
}

/**
 * GATE 5b (Master Unlock Guard):
 * Prevents unlocking Master Data once Shop Floor WOTs have already entered active execution or completion.
 */
export function assertProjectReadyForUnlockMaster(
  db: Database.Database,
  projectId: string,
): GateCheckResult {
  const activeWots = db
    .prepare(
      `SELECT COUNT(*) as cnt
       FROM work_order_tickets
       WHERE project_id = ? AND UPPER(COALESCE(status, '')) IN ('IN_PROGRESS', 'RUNNING', 'COMPLETED', 'FINISHED')`,
    )
    .get(projectId) as any;

  if (activeWots && Number(activeWots.cnt) > 0) {
    return {
      allowed: false,
      code: "ISA95_WOT_ALREADY_EXECUTING",
      error: `HARD STOP (ISA-95 Gate 5): Master Data tidak dapat dibuka kembali karena sudah ada ${activeWots.cnt} Work Order Ticket (WOT) yang berjalan atau selesai di lantai produksi.`,
    };
  }

  return { allowed: true };
}

/**
 * GATE 5c (Shop Floor Start / Line Execution Gate):
 * Enforces BOM Authorized + BOP Authorized + Master Locked + Zero Active NDP + SCM Material Gate Ready.
 */
export function assertProjectReadyForShopFloorStart(
  db: Database.Database,
  projectId: string,
  scmGateResult?: { canStart?: boolean; overallReady?: boolean; blockingReasons?: string[]; message?: string },
): GateCheckResult {
  const project = db
    .prepare("SELECT id, name, status, bom_status, bop_status, is_master_set FROM projects WHERE id = ?")
    .get(projectId) as any;

  if (!project) {
    return { allowed: false, code: "ISA95_PROJECT_NOT_FOUND", error: "Project not found." };
  }

  const bomStatus = String(project.bom_status || "DRAFT").toUpperCase();
  const bopStatus = String(project.bop_status || "DRAFT").toUpperCase();
  if (bomStatus !== "AUTHORIZED" || bopStatus !== "AUTHORIZED") {
    return {
      allowed: false,
      code: "ISA95_ENGINEERING_LOCKED",
      error: `HARD STOP (ISA-95 Gate 5): Produksi tidak dapat dimulai sebelum BOM (${bomStatus}) dan BOP (${bopStatus}) keduanya berstatus AUTHORIZED.`,
    };
  }

  if (Number(project.is_master_set || 0) !== 1) {
    return {
      allowed: false,
      code: "ISA95_MASTER_NOT_SET",
      error: "HARD STOP (ISA-95 Gate 5): Master Setup & penugasan stasiun/operator oleh PPIC belum dikunci (is_master_set = 0). Selesaikan Master Setup di PPIC Planning Hub terlebih dahulu.",
    };
  }

  const activeNdp = db
    .prepare("SELECT COUNT(*) as cnt FROM notice_to_down_processes WHERE project_id = ? AND status = 'ACTIVE'")
    .get(projectId) as any;

  if (activeNdp && Number(activeNdp.cnt) > 0) {
    return {
      allowed: false,
      code: "ISA95_ACTIVE_NDP",
      error: "HARD STOP (ISA-95 Gate 5): Tidak dapat memulai lini produksi saat masih ada Notice to Down Process (NDP) berstatus ACTIVE.",
    };
  }

  if (scmGateResult && scmGateResult.canStart === false) {
    const reasons = Array.isArray(scmGateResult.blockingReasons) && scmGateResult.blockingReasons.length > 0
      ? scmGateResult.blockingReasons.slice(0, 3).join("; ")
      : scmGateResult.message || "Material belum dialokasikan atau belum tersedia di gudang.";
    return {
      allowed: false,
      code: "ISA95_SCM_NOT_READY",
      error: `HARD STOP (ISA-95 Gate 5 - Material Readiness): ${reasons}`,
    };
  }

  return { allowed: true };
}

/**
 * GATE 4 (Finance AP 3-Way Match — Fan-Out-Safe & Strictly QC-Passed + Warehouse-Intaken):
 * Aggregates `pr_items` weighted unit price per `(po_id, item_id)` first to eliminate Cartesian multiplication,
 * then computes passed DPP and warehouse-intaken DPP strictly from IQC-verified (`iqc_verified = 1`) GRN quantities.
 */
export function computeThreeWayMatchSummary(
  db: Database.Database,
  poId: string,
): ThreeWayMatchSummary | null {
  const po = db
    .prepare("SELECT * FROM purchase_orders WHERE id = ?")
    .get(poId) as any;

  if (!po) return null;

  const poBreakdown = calculateFinancialBreakdown({
    grossAmount: Number(po.dpp || po.total_amount || 0),
    taxRate: po.ppn_rate,
    pphRate: po.pph_rate,
    taxScheme: (po.tax_scheme || "DPP_NILAI_LAIN") as TaxScheme,
    roundingFactor: Number(po.rounding_factor) || 0,
  });
  const poTargetTotal =
    Number(po.pph_rate || 0) > 0 ? poBreakdown.netPayable : poBreakdown.grandTotal;

  // Fan-out-safe weighted average unit price per (po_id, item_id)
  const grnAgg = db
    .prepare(
      `WITH po_item_prices AS (
         SELECT
           item_id,
           CASE
             WHEN SUM(COALESCE(qty, 0)) > 0
               THEN SUM(COALESCE(qty, 0) * COALESCE(unit_price, 0)) / SUM(COALESCE(qty, 0))
             ELSE AVG(COALESCE(unit_price, 0))
           END AS weighted_unit_price
         FROM pr_items
         WHERE po_id = ?
         GROUP BY item_id
       )
       SELECT
         COALESCE(SUM(
           CASE
             WHEN COALESCE(g.iqc_verified, 1) = 1 AND g.qc_status IN ('PASSED', 'CONDITIONAL')
               THEN COALESCE(gi.qty_passed, CASE WHEN g.qc_status = 'REJECTED' THEN 0 ELSE gi.qty_received END) * COALESCE(pip.weighted_unit_price, 0)
             ELSE 0
           END
         ), 0) AS qc_passed_dpp,
         COALESCE(SUM(
           CASE
             WHEN COALESCE(g.iqc_verified, 1) = 1
                  AND g.qc_status IN ('PASSED', 'CONDITIONAL')
                  AND g.inventory_updated_at IS NOT NULL
               THEN COALESCE(gi.qty_passed, CASE WHEN g.qc_status = 'REJECTED' THEN 0 ELSE gi.qty_received END) * COALESCE(pip.weighted_unit_price, 0)
             ELSE 0
           END
         ), 0) AS intaken_dpp,
         COALESCE(SUM(
           CASE
             WHEN COALESCE(g.iqc_verified, 1) = 1
               THEN COALESCE(gi.qty_rejected, CASE WHEN g.qc_status = 'REJECTED' THEN gi.qty_received ELSE 0 END)
             ELSE 0
           END
         ), 0) AS rejected_qty_total
       FROM grn_items gi
       JOIN grns g ON gi.grn_id = g.id
       LEFT JOIN po_item_prices pip ON pip.item_id = gi.item_id
       WHERE g.po_id = ?`,
    )
    .get(poId, poId) as any;

  const grnCounts = db
    .prepare(
      `SELECT
         SUM(CASE WHEN COALESCE(iqc_verified, 1) = 0 THEN 1 ELSE 0 END) AS pending_iqc_count,
         SUM(CASE WHEN COALESCE(iqc_verified, 1) = 1 AND qc_status IN ('PASSED', 'CONDITIONAL') AND inventory_updated_at IS NULL THEN 1 ELSE 0 END) AS pending_putaway_count
       FROM grns
       WHERE po_id = ?`,
    )
    .get(poId) as any;

  const qcPassedDpp = Math.round(Number(grnAgg?.qc_passed_dpp || 0) * 100) / 100;
  const intakenDpp = Math.round(Number(grnAgg?.intaken_dpp || 0) * 100) / 100;
  const pendingPutawayDpp = Math.max(0, Math.round((qcPassedDpp - intakenDpp) * 100) / 100);
  const rejectedQtyTotal = Math.round(Number(grnAgg?.rejected_qty_total || 0) * 1000) / 1000;

  const passedBreakdown = calculateFinancialBreakdown({
    grossAmount: qcPassedDpp,
    taxRate: po.ppn_rate,
    pphRate: po.pph_rate,
    taxScheme: (po.tax_scheme || "DPP_NILAI_LAIN") as TaxScheme,
  });
  const qcPassedGrossTotal =
    Number(po.pph_rate || 0) > 0 ? passedBreakdown.netPayable : passedBreakdown.grandTotal;

  const intakenBreakdown = calculateFinancialBreakdown({
    grossAmount: intakenDpp,
    taxRate: po.ppn_rate,
    pphRate: po.pph_rate,
    taxScheme: (po.tax_scheme || "DPP_NILAI_LAIN") as TaxScheme,
  });
  const intakenPayableTotal =
    Number(po.pph_rate || 0) > 0 ? intakenBreakdown.netPayable : intakenBreakdown.grandTotal;

  const amountPaid = Math.round(Number(po.amount_paid || 0) * 100) / 100;
  const remainingPayable = Math.max(0, Math.round((intakenPayableTotal - amountPaid) * 100) / 100);
  const billVerified = Boolean(po.bill_verified_at && po.vendor_invoice_number);

  const pendingIqcCount = Number(grnCounts?.pending_iqc_count || 0);
  const pendingPutawayCount = Number(grnCounts?.pending_putaway_count || 0);

  let matchStatus: ThreeWayMatchSummary["three_way_match_status"] = "AWAITING_GRN";
  if (String(po.payment_status || "").toUpperCase() === "PAID" || (poTargetTotal > 0 && amountPaid >= poTargetTotal - 1)) {
    matchStatus = "PAID";
  } else if (billVerified && intakenDpp > 0) {
    matchStatus = "VERIFIED";
  } else if (intakenDpp > 0) {
    matchStatus = "READY_TO_VERIFY";
  } else if (pendingPutawayCount > 0 || qcPassedDpp > 0) {
    matchStatus = "AWAITING_PUTAWAY";
  } else if (pendingIqcCount > 0) {
    matchStatus = "AWAITING_IQC";
  } else {
    matchStatus = "AWAITING_GRN";
  }

  return {
    po_id: po.id,
    po_number: po.po_number || po.id,
    po_status: po.status || "DRAFTED",
    ordered_dpp: Math.round(Number(po.dpp || po.total_amount || 0) * 100) / 100,
    po_target_total: Math.round(poTargetTotal * 100) / 100,
    qc_passed_dpp: qcPassedDpp,
    qc_passed_gross_total: Math.round(qcPassedGrossTotal * 100) / 100,
    intaken_dpp: intakenDpp,
    intaken_payable_total: Math.round(intakenPayableTotal * 100) / 100,
    pending_putaway_dpp: pendingPutawayDpp,
    pending_iqc_grn_count: pendingIqcCount,
    pending_putaway_grn_count: pendingPutawayCount,
    rejected_qty_total: rejectedQtyTotal,
    amount_paid: amountPaid,
    remaining_payable: remainingPayable,
    bill_verified: billVerified,
    vendor_invoice_number: po.vendor_invoice_number || null,
    vendor_invoice_amount:
      po.vendor_invoice_amount !== undefined && po.vendor_invoice_amount !== null
        ? Number(po.vendor_invoice_amount)
        : null,
    three_way_match_status: matchStatus,
  };
}

/**
 * Duplicate Vendor Invoice Guard (AP 3-Way Match):
 * Rejects reusing the same vendor_invoice_number for the same supplier across different non-cancelled POs.
 */
export function assertUniqueVendorInvoice(
  db: Database.Database,
  poId: string,
  supplierId: string | null,
  supplierName: string,
  vendorInvoiceNumber: string,
): GateCheckResult {
  const cleanInv = String(vendorInvoiceNumber || "").trim().toUpperCase();
  if (!cleanInv) {
    return {
      allowed: false,
      code: "ISA95_VENDOR_INVOICE_REQUIRED",
      error: "Vendor invoice number is required for 3-Way Match verification.",
    };
  }

  const dup = db
    .prepare(
      `SELECT id, po_number, supplier_name
       FROM purchase_orders
       WHERE id != ?
         AND COALESCE(status, '') != 'CANCELLED'
         AND UPPER(TRIM(COALESCE(vendor_invoice_number, ''))) = ?
         AND COALESCE(supplier_id, supplier_name) = ?
       LIMIT 1`,
    )
    .get(poId, cleanInv, supplierId || supplierName) as any;

  if (dup) {
    return {
      allowed: false,
      code: "ISA95_DUPLICATE_VENDOR_INVOICE",
      error: `HARD STOP (ISA-95 Gate 4 - Duplicate Bill): Nomor faktur vendor [${vendorInvoiceNumber.trim()}] sudah pernah diverifikasi pada PO ${dup.po_number || dup.id} (${dup.supplier_name}). Pembayaran ganda diblokir.`,
    };
  }

  return { allowed: true };
}

/**
 * End-to-End ISA-95 / APICS Value Stream Compliance Audit
 * Evaluates all 6 sequential manufacturing value stream gates live from SQLite.
 */
export function evaluateIsa95ValueStreamAudit(db: Database.Database) {
  const gates: Isa95GateStageReport[] = [];

  // Gate 1: Commercial -> Engineering (BOM & BOP Authorization on active projects)
  const activeProjects = db
    .prepare(
      `SELECT id, name, spk_number, status, COALESCE(bom_status, 'DRAFT') as bom_status,
              COALESCE(bop_status, 'DRAFT') as bop_status, COALESCE(is_master_set, 0) as is_master_set
       FROM projects
       WHERE deleted_at IS NULL
         AND archived_at IS NULL
         AND id NOT IN ('GENERAL', 'CONSUMABLE', 'TRANSPORTATION', 'OTHERS')
         AND COALESCE(status, '') NOT IN ('CANCELLED', 'CLOSED', 'FINISHED', 'COMPLETED', 'INTERNAL_OVERHEAD')
       ORDER BY created_at DESC`,
    )
    .all() as any[];

  const engPending = activeProjects.filter(
    (p) => String(p.bom_status).toUpperCase() !== "AUTHORIZED" || String(p.bop_status).toUpperCase() !== "AUTHORIZED",
  );
  gates.push({
    gate_id: "GATE_1_ENGINEERING",
    stage_number: 1,
    level: "ISA-95 L4",
    name: "Engineering BOM & BOP Lock",
    status: engPending.length === 0 ? "HEALTHY" : "WARNING",
    total_checked: activeProjects.length,
    compliant_count: activeProjects.length - engPending.length,
    exception_count: engPending.length,
    summary:
      engPending.length === 0
        ? "Seluruh proyek aktif telah memiliki BOM & BOP ter-otorisasi."
        : `${engPending.length} proyek aktif menunggu otorisasi BOM atau BOP sebelum Master Setup.`,
    action_path: "/engineering",
    exceptions: engPending.slice(0, 8).map((p) => ({
      id: p.id,
      ref: p.spk_number || p.id,
      label: p.name,
      reason: `BOM: ${p.bom_status} · BOP: ${p.bop_status}`,
    })),
  });

  // Gate 2: MRP & Purchase Request Authorization before PO
  const activePrs = db
    .prepare(
      `SELECT pr.id, pr.pr_number, pr.status, pr.project_id, COALESCE(pr.source_type, 'MRP_NETTING') as source_type,
              p.name as project_name
       FROM purchase_requests pr
       LEFT JOIN projects p ON pr.project_id = p.id
       WHERE COALESCE(pr.archived, 0) = 0
         AND COALESCE(pr.status, '') NOT IN ('CANCELLED', 'RECEIVED', 'COMPLETED')
       ORDER BY pr.created_at DESC`,
    )
    .all() as any[];

  const unauthPrs = activePrs.filter((pr) =>
    ["DRAFTED", "PENDING_APPROVAL", "PENDING", "REVISION"].includes(String(pr.status || "").toUpperCase()),
  );
  gates.push({
    gate_id: "GATE_2_MRP_PR",
    stage_number: 2,
    level: "ISA-95 L4",
    name: "MRP Netting & PR Authorization",
    status: unauthPrs.length === 0 ? "HEALTHY" : "WARNING",
    total_checked: activePrs.length,
    compliant_count: activePrs.length - unauthPrs.length,
    exception_count: unauthPrs.length,
    summary:
      unauthPrs.length === 0
        ? "Semua Purchase Request aktif telah ter-otorisasi untuk diterbitkan menjadi PO."
        : `${unauthPrs.length} PR menunggu otorisasi (diblokir untuk PO sampai disetujui).`,
    action_path: "/procurement-plan?tab=pr-registry",
    exceptions: unauthPrs.slice(0, 8).map((pr) => ({
      id: pr.id,
      ref: pr.pr_number,
      label: pr.project_name || pr.project_id || "General",
      reason: `Status: ${pr.status} · Source: ${pr.source_type}`,
    })),
  });

  // Gate 3: Receiving -> IQC Quarantine -> Warehouse Putaway
  const openGrns = db
    .prepare(
      `SELECT g.id, g.po_id, g.received_date, g.qc_status, COALESCE(g.iqc_verified, 1) as iqc_verified,
              g.inventory_updated_at, po.po_number, po.supplier_name
       FROM grns g
       JOIN purchase_orders po ON g.po_id = po.id
       WHERE g.inventory_updated_at IS NULL
       ORDER BY g.received_date ASC`,
    )
    .all() as any[];

  const pendingIqc = openGrns.filter((g) => Number(g.iqc_verified) === 0);
  const pendingPutaway = openGrns.filter(
    (g) => Number(g.iqc_verified) === 1 && ["PASSED", "CONDITIONAL"].includes(String(g.qc_status || "").toUpperCase()),
  );

  gates.push({
    gate_id: "GATE_3_IQC_PUTAWAY",
    stage_number: 3,
    level: "ISA-95 L3",
    name: "Incoming QC & Warehouse Putaway",
    status: pendingIqc.length > 0 ? "BLOCKED" : pendingPutaway.length > 0 ? "WARNING" : "HEALTHY",
    total_checked: openGrns.length,
    compliant_count: Math.max(0, openGrns.length - pendingIqc.length - pendingPutaway.length),
    exception_count: pendingIqc.length + pendingPutaway.length,
    summary:
      pendingIqc.length + pendingPutaway.length === 0
        ? "Tidak ada antrean karantina IQC maupun putaway gudang yang tertahan."
        : `${pendingIqc.length} GRN di karantina PENDING_QC · ${pendingPutaway.length} GRN lulus IQC menunggu Warehouse Putaway.`,
    action_path: pendingIqc.length > 0 ? "/qc/incoming-material" : "/warehouse",
    exceptions: [...pendingIqc, ...pendingPutaway].slice(0, 8).map((g) => ({
      id: g.id,
      ref: g.po_number || g.po_id,
      label: `${g.id} · ${g.supplier_name}`,
      reason:
        Number(g.iqc_verified) === 0
          ? "Tertahan di karantina IQC (PENDING_QC)"
          : `Lulus IQC (${g.qc_status}) — menunggu Warehouse Putaway`,
    })),
  });

  // Gate 4: Material Allocations & Stock Reservation Shortages
  const activeReservations = db
    .prepare(
      `SELECT r.id, r.project_id, r.item_id, r.qty, r.status,
              p.name as project_name, i.item_code, i.name as item_name
       FROM inventory_reservations r
       LEFT JOIN projects p ON r.project_id = p.id
       LEFT JOIN items i ON r.item_id = i.id
       WHERE COALESCE(UPPER(r.status), 'ACTIVE') NOT IN ('CONSUMED', 'RELEASED', 'CANCELLED', 'CLOSED')`,
    )
    .all() as any[];

  const shortageRes = activeReservations.filter((r) =>
    ["SHORTAGE", "PARTIAL"].includes(String(r.status || "").toUpperCase()),
  );

  gates.push({
    gate_id: "GATE_4_ALLOCATIONS",
    stage_number: 4,
    level: "ISA-95 L4",
    name: "Material Reservation & Allocation",
    status: shortageRes.length === 0 ? "HEALTHY" : "WARNING",
    total_checked: activeReservations.length,
    compliant_count: activeReservations.length - shortageRes.length,
    exception_count: shortageRes.length,
    summary:
      shortageRes.length === 0
        ? "Seluruh reservasi material proyek aktif terpenuhi."
        : `${shortageRes.length} baris reservasi material masih berstatus SHORTAGE / PARTIAL.`,
    action_path: "/ppic?tab=allocations",
    exceptions: shortageRes.slice(0, 8).map((r) => ({
      id: r.id,
      ref: r.item_code || r.item_id,
      label: `${r.item_name || "Material"} · ${r.project_name || r.project_id}`,
      reason: `Status: ${r.status} · Qty: ${r.qty}`,
    })),
  });

  // Gate 5: Shop Floor MES Readiness (Master Lock + Active NDP Check)
  const masterPending = activeProjects.filter(
    (p) =>
      String(p.bom_status).toUpperCase() === "AUTHORIZED" &&
      String(p.bop_status).toUpperCase() === "AUTHORIZED" &&
      Number(p.is_master_set || 0) !== 1,
  );
  const activeNdps = db
    .prepare(
      `SELECT n.id, n.project_id, n.reason_category, p.name as project_name
       FROM notice_to_down_processes n
       LEFT JOIN projects p ON n.project_id = p.id
       WHERE n.status = 'ACTIVE'`,
    )
    .all() as any[];

  gates.push({
    gate_id: "GATE_5_MES_EXECUTION",
    stage_number: 5,
    level: "ISA-95 L3",
    name: "Shop Floor Master & MES Execution",
    status: activeNdps.length > 0 ? "BLOCKED" : masterPending.length > 0 ? "WARNING" : "HEALTHY",
    total_checked: activeProjects.length,
    compliant_count: Math.max(0, activeProjects.length - masterPending.length - activeNdps.length),
    exception_count: masterPending.length + activeNdps.length,
    summary:
      activeNdps.length === 0 && masterPending.length === 0
        ? "Lini produksi terkunci sesuai Master Setup tanpa gangguan NDP aktif."
        : `${activeNdps.length} NDP aktif menghentikan proses · ${masterPending.length} proyek siap menunggu Master Lock.`,
    action_path: "/ppic",
    exceptions: [
      ...activeNdps.map((n) => ({
        id: n.id,
        ref: n.project_id,
        label: n.project_name || n.project_id,
        reason: `Active Downtime (NDP): ${n.reason_category || "HOLD"}`,
      })),
      ...masterPending.map((p) => ({
        id: p.id,
        ref: p.spk_number || p.id,
        label: p.name,
        reason: "BOM & BOP Authorized — menunggu PPIC Master Lock",
      })),
    ].slice(0, 8),
  });

  // Gate 6: Finance AP 3-Way Match Readiness
  const openPos = db
    .prepare(
      `SELECT id, po_number, supplier_name, status, payment_status
       FROM purchase_orders
       WHERE COALESCE(archived, 0) = 0
         AND COALESCE(status, '') NOT IN ('CANCELLED', 'DRAFTED', 'REJECTED')
         AND COALESCE(payment_status, 'UNPAID') != 'PAID'
       ORDER BY created_at DESC
       LIMIT 100`,
    )
    .all() as any[];

  const apPendingVerify: Array<{ id: string; ref: string; label: string; reason: string }> = [];
  for (const po of openPos) {
    const summary = computeThreeWayMatchSummary(db, po.id);
    if (!summary) continue;
    if (
      summary.three_way_match_status === "READY_TO_VERIFY" ||
      summary.three_way_match_status === "AWAITING_PUTAWAY" ||
      summary.three_way_match_status === "AWAITING_IQC"
    ) {
      apPendingVerify.push({
        id: po.id,
        ref: po.po_number || po.id,
        label: po.supplier_name,
        reason:
          summary.three_way_match_status === "READY_TO_VERIFY"
            ? `Putaway selesai (Rp ${summary.intaken_payable_total.toLocaleString("id-ID")}) — menunggu Verify Vendor Bill`
            : summary.three_way_match_status === "AWAITING_PUTAWAY"
              ? `Lulus IQC — menunggu Putaway Gudang sebelum 3-Way Match`
              : `Menunggu inspeksi IQC sebelum 3-Way Match`,
      });
    }
  }

  gates.push({
    gate_id: "GATE_6_FINANCE_3WAY",
    stage_number: 6,
    level: "ISA-95 L4",
    name: "Finance AP 3-Way Match",
    status: apPendingVerify.length === 0 ? "HEALTHY" : "WARNING",
    total_checked: openPos.length,
    compliant_count: Math.max(0, openPos.length - apPendingVerify.length),
    exception_count: apPendingVerify.length,
    summary:
      apPendingVerify.length === 0
        ? "Seluruh PO aktif telah sinkron dengan GRN Putaway & verifikasi faktur vendor."
        : `${apPendingVerify.length} PO menunggu penyelesaian IQC, Putaway Gudang, atau verifikasi faktur 3-Way Match.`,
    action_path: "/payables",
    exceptions: apPendingVerify.slice(0, 8),
  });

  const healthyCount = gates.filter((g) => g.status === "HEALTHY").length;
  const blockedCount = gates.filter((g) => g.status === "BLOCKED").length;

  return {
    timestamp: new Date().toISOString(),
    standard: "ISA-95 / APICS Manufacturing Value Stream",
    overall_status: blockedCount > 0 ? "BLOCKED" : healthyCount === gates.length ? "HEALTHY" : "ATTENTION",
    healthy_gates: healthyCount,
    total_gates: gates.length,
    gates,
  };
}
