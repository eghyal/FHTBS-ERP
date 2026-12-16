import { computeRequiredEdgeInputQty, type BopGraphEdge } from "./bopGraph.ts";
import { fromMinorUnits, toMinorUnits } from "./quantity.ts";

/**
 * Branded type guarantee: Execution start gates ONLY accept ActualShopFloorSupply
 * sourced from canonical Warehouse Terminal Issue + WIP Transfer ledgers.
 * PlannedSupplySnapshot (warehouse freeStock, open PO, ETA) CANNOT be passed to the gate.
 */
export interface ActualShopFloorSupply {
  readonly _brand: "ACTUAL_SHOP_FLOOR_LEDGER";
  itemBalances: Array<{
    itemId: string;
    itemCode: string;
    itemName: string;
    uom: string;
    issuedMinor: number;
    returnedMinor: number;
    consumedMinor: number;
    scrappedMinor: number;
    quarantinedMinor: number;
    activeClaimedMinor: number;
    freeFloorMinor: number;
  }>;
  proxyOnlyDetectedItems?: Array<{
    itemId: string;
    itemCode: string;
    proxyReason: string;
  }>;
}

export interface PlannedSupplySnapshot {
  readonly _brand: "PLANNED_SUPPLY_ONLY";
  warehouseFreeStock: Record<string, number>;
  openPoQty: Record<string, number>;
  expectedEtaDate: Record<string, string>;
}

export type GateBlockerCode =
  | "NO_ACTIVE_BOP_BOM_REVISION"
  | "CYCLE_IN_BOP_GRAPH"
  | "MISSING_BOP_PREDECESSOR_NODE"
  | "LEGACY_RECONCILIATION_QUARANTINE"
  | "MATERIAL_NOT_ISSUED_TO_FLOOR"
  | "MATERIAL_PROXY_ONLY_REJECTED"
  | "PREDECESSOR_WOT_NOT_COMPLETED"
  | "PREDECESSOR_QC_HOLD"
  | "PREDECESSOR_NOT_TRANSFERRED"
  | "TAIL_LOT_MISMATCH"
  | "CONCURRENT_WIP_ALREADY_CLAIMED"
  | "ACTIVE_MACHINE_OR_QC_NDP"
  | "MISSING_RESOURCE_OR_SHIFT";

export interface GateBlocker {
  code: GateBlockerCode;
  severity: "BLOCKING" | "WARNING";
  message: string;
  itemId?: string;
  edgeId?: string;
  predecessorStepId?: string;
  actionHint?: string;
}

export interface WipEdgeInputStatus {
  edge: BopGraphEdge;
  predecessorProcessName: string;
  predecessorCompletedQty: number;
  predecessorQcReleasedQty: number;
  predecessorQcHoldQty: number;
  transferredToTargetQty: number;
  alreadyClaimedQty: number;
  availableUnclaimedWipQty: number;
  predecessorWotStatus: string;
}

export interface BomKitRequirement {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  requiredForWotQty: number;
  requiredForWotMinor: number;
}

export interface OperationWotStartGateInput {
  projectId: string;
  wotNumber: string;
  wotTargetQty: number;
  isTailWot: boolean;
  bomAuthorized: boolean;
  bopAuthorized: boolean;
  isMasterLocked: boolean;
  bopDagValid: boolean;
  bopCycleDescription?: string | null;
  bopMissingPredecessorDescription?: string | null;
  legacyQuarantineCount: number;
  activeBlockingNdps: Array<{ id: string; ndpCode: string; reasonCategory: string; title: string }>;
  requiredMaterials: BomKitRequirement[];
  actualFloorSupply: ActualShopFloorSupply;
  incomingWipEdges: WipEdgeInputStatus[];
  hasResourceOrOperatorConfigured: boolean;
  hasActiveMachineConflict: boolean;
}

export interface OperationWotStartGateEvaluation {
  allowed: boolean;
  blockers: GateBlocker[];
  requiredMaterialClaims: Array<{ itemId: string; uom: string; qty: number; qtyMinor: number }>;
  requiredWipClaims: Array<{ edgeId: string; fromStepId: string; qty: number }>;
}

/**
 * Pure deterministic evaluator for Operation × WOT Start Gate.
 * Runs both for read-only readiness UI AND inside authoritative atomic start transaction.
 */
export function evaluateOperationWotStartGate(
  input: OperationWotStartGateInput,
): OperationWotStartGateEvaluation {
  const blockers: GateBlocker[] = [];
  const requiredMaterialClaims: Array<{ itemId: string; uom: string; qty: number; qtyMinor: number }> = [];
  const requiredWipClaims: Array<{ edgeId: string; fromStepId: string; qty: number }> = [];

  if (!input.bomAuthorized || !input.bopAuthorized || !input.isMasterLocked) {
    blockers.push({
      code: "NO_ACTIVE_BOP_BOM_REVISION",
      severity: "BLOCKING",
      message: `Dokumen Engineering/PPIC belum terkunci penuh (BOM: ${input.bomAuthorized ? "OK" : "LOCKED"}, BOP: ${input.bopAuthorized ? "OK" : "LOCKED"}, Master: ${input.isMasterLocked ? "SET" : "UNSET"}).`,
      actionHint: "Otorisasi BOM & BOP lalu kunci Master Setup di PPIC.",
    });
  }

  if (!input.bopDagValid) {
    if (input.bopMissingPredecessorDescription) {
      blockers.push({
        code: "MISSING_BOP_PREDECESSOR_NODE",
        severity: "BLOCKING",
        message: input.bopMissingPredecessorDescription,
        actionHint: "Perbaiki tautan predecessor yang hilang di Engineering BOP.",
      });
    } else {
      blockers.push({
        code: "CYCLE_IN_BOP_GRAPH",
        severity: "BLOCKING",
        message: input.bopCycleDescription || "Graf BOP mengandung siklus ketergantungan (circular dependency).",
        actionHint: "Hapus siklus ketergantungan pada Engineering BOP.",
      });
    }
  }

  if (input.legacyQuarantineCount > 0) {
    blockers.push({
      code: "LEGACY_RECONCILIATION_QUARANTINE",
      severity: "BLOCKING",
      message: `${input.legacyQuarantineCount} catatan suplai/WIP lama masih berstatus karantina verifikasi (Kelas B/C).`,
      actionHint: "Verifikasi atau tolak bukti rekonsiliasi lama sebelum eksekusi.",
    });
  }

  if (input.activeBlockingNdps.length > 0) {
    const first = input.activeBlockingNdps[0];
    blockers.push({
      code: "ACTIVE_MACHINE_OR_QC_NDP",
      severity: "BLOCKING",
      message: `Terblokir NDP aktif [${first.ndpCode || first.id}] (${first.reasonCategory}): ${first.title}`,
      actionHint: "Selesaikan inspeksi atau perbaikan NDP terkait.",
    });
  }

  if (!input.hasResourceOrOperatorConfigured || input.hasActiveMachineConflict) {
    blockers.push({
      code: "MISSING_RESOURCE_OR_SHIFT",
      severity: "BLOCKING",
      message: input.hasActiveMachineConflict
        ? "Mesin atau operator terikat masih menjalankan proses/WOT lain secara bersamaan."
        : "Stasiun/mesin/operator belum ditetapkan untuk operasi ini.",
      actionHint: "Tetapkan resource tersedia atau selesaikan WOT lain terlebih dahulu.",
    });
  }

  // 1. Validate canonical Shop Floor Material Ledger balances (never warehouse stock/PO proxies)
  const balanceByItem = new Map(
    input.actualFloorSupply.itemBalances.map((b) => [b.itemId, b]),
  );
  const proxyByItem = new Map(
    (input.actualFloorSupply.proxyOnlyDetectedItems || []).map((p) => [p.itemId, p]),
  );

  for (const reqMat of input.requiredMaterials) {
    const reqMinor =
      reqMat.requiredForWotMinor > 0
        ? reqMat.requiredForWotMinor
        : toMinorUnits(reqMat.requiredForWotQty, reqMat.uom);
    if (reqMinor <= 0) continue;

    const bal = balanceByItem.get(reqMat.itemId);
    const freeFloorMinor = Math.max(0, bal?.freeFloorMinor || 0);

    if (freeFloorMinor < reqMinor) {
      const shortageQty = fromMinorUnits(reqMinor - freeFloorMinor, reqMat.uom);
      const proxy = proxyByItem.get(reqMat.itemId);

      blockers.push({
        code: proxy ? "MATERIAL_PROXY_ONLY_REJECTED" : "MATERIAL_NOT_ISSUED_TO_FLOOR",
        severity: "BLOCKING",
        itemId: reqMat.itemId,
        message: proxy
          ? `Material [${reqMat.itemCode}] ${reqMat.itemName} baru berstatus ${proxy.proxyReason}; wajib konfirmasi pengeluaran fisik di Terminal Gudang ke proyek ini (kurang ${shortageQty} ${reqMat.uom}).`
          : `Material [${reqMat.itemCode}] ${reqMat.itemName} di lantai produksi tidak cukup untuk WOT ${input.wotNumber} (butuh ${reqMat.requiredForWotQty} ${reqMat.uom}, tersedia bebas ${fromMinorUnits(freeFloorMinor, reqMat.uom)} ${reqMat.uom}).`,
        actionHint: "Keluarkan material ke proyek melalui Terminal Gudang (ISSUE_TO_PROJECT).",
      });
    } else {
      requiredMaterialClaims.push({
        itemId: reqMat.itemId,
        uom: reqMat.uom,
        qty: reqMat.requiredForWotQty,
        qtyMinor: reqMinor,
      });
    }
  }

  // 2. Validate incoming WIP per BOP edge (FULL_WOT enforced including intra-station + tail)
  for (const edgeStatus of input.incomingWipEdges) {
    const { edge } = edgeStatus;
    if (edge.edgeKind === "CONTROL_ONLY") {
      continue;
    }

    const requiredInput = computeRequiredEdgeInputQty(input.wotTargetQty, edge);
    if (requiredInput <= 0) continue;

    if (edgeStatus.predecessorQcHoldQty > 0 && edgeStatus.availableUnclaimedWipQty < requiredInput) {
      blockers.push({
        code: "PREDECESSOR_QC_HOLD",
        severity: "BLOCKING",
        edgeId: edge.id,
        predecessorStepId: edge.fromStepId,
        message: `Output ${edgeStatus.predecessorProcessName} untuk ${input.wotNumber} tertahan QC Hold (${edgeStatus.predecessorQcHoldQty} unit menunggu rilis QC).`,
        actionHint: "Selesaikan inspeksi & rilis QC pada operasi sebelumnya.",
      });
      continue;
    }

    if (edgeStatus.availableUnclaimedWipQty < requiredInput) {
      const hasUncertainClaim =
        edgeStatus.transferredToTargetQty >= requiredInput &&
        edgeStatus.alreadyClaimedQty > 0 &&
        edgeStatus.availableUnclaimedWipQty < requiredInput;

      if (hasUncertainClaim) {
        blockers.push({
          code: "CONCURRENT_WIP_ALREADY_CLAIMED",
          severity: "BLOCKING",
          edgeId: edge.id,
          predecessorStepId: edge.fromStepId,
          message: `WIP dari ${edgeStatus.predecessorProcessName} sudah diklaim cabang/WOT lain (tersisa bebas ${edgeStatus.availableUnclaimedWipQty}, butuh ${requiredInput}).`,
          actionHint: "Kirim lot WIP tambahan dari operasi sebelumnya.",
        });
      } else if (edgeStatus.predecessorQcReleasedQty >= requiredInput && edgeStatus.transferredToTargetQty < requiredInput) {
        blockers.push({
          code: "PREDECESSOR_NOT_TRANSFERRED",
          severity: "BLOCKING",
          edgeId: edge.id,
          predecessorStepId: edge.fromStepId,
          message: `${edgeStatus.predecessorProcessName} (${input.wotNumber}) sudah lolos QC (${edgeStatus.predecessorQcReleasedQty} unit) tetapi belum ditransfer secara eksplisit${edge.isIntraStation ? " (intra-stasiun wajib transfer WOT penuh)" : ""}.`,
          actionHint: "Klik Transfer WIP atau Complete & Transfer pada operasi sumber.",
        });
      } else if (input.isTailWot && edgeStatus.predecessorCompletedQty > 0 && edgeStatus.predecessorCompletedQty < requiredInput) {
        blockers.push({
          code: "TAIL_LOT_MISMATCH",
          severity: "BLOCKING",
          edgeId: edge.id,
          predecessorStepId: edge.fromStepId,
          message: `WOT Tail ${input.wotNumber} membutuhkan ${requiredInput} unit dari ${edgeStatus.predecessorProcessName}, baru siap ${edgeStatus.availableUnclaimedWipQty} unit.`,
          actionHint: "Selesaikan sisa unit tail lalu transfer ke operasi tujuan.",
        });
      } else {
        blockers.push({
          code: "PREDECESSOR_WOT_NOT_COMPLETED",
          severity: "BLOCKING",
          edgeId: edge.id,
          predecessorStepId: edge.fromStepId,
          message: `${edgeStatus.predecessorProcessName} untuk ${input.wotNumber} belum memenuhi target ${edge.transferMode} (${edgeStatus.availableUnclaimedWipQty}/${requiredInput} unit siap ditransfer).`,
          actionHint: `Selesaikan dan transfer ${requiredInput} unit pada ${edgeStatus.predecessorProcessName}.`,
        });
      }
    } else {
      requiredWipClaims.push({
        edgeId: edge.id,
        fromStepId: edge.fromStepId,
        qty: requiredInput,
      });
    }
  }

  return {
    allowed: blockers.length === 0,
    blockers,
    requiredMaterialClaims,
    requiredWipClaims,
  };
}
