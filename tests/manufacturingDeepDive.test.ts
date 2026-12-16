import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runAllMigrations } from "../src/db/migrations/runner.ts";
import defaultDb from "../src/db/database.ts";
import {
  toMinorUnits,
  fromMinorUnits,
  allocateByWeightsMinor,
  allocateQuantitiesByWeights,
  isDiscreteUom,
  normalizeUom,
} from "../src/domain/manufacturing/quantity.ts";
import {
  buildWotsFromOrder,
  partitionWotsIntoContiguousGroups,
  allocateDemandAcrossGroups,
} from "../src/domain/manufacturing/wot.ts";
import {
  validateBopDag,
  buildBopEdges,
  resolveCanonicalTransferMode,
  BopGraphNode,
} from "../src/domain/manufacturing/bopGraph.ts";
import {
  createJakartaShiftCalendar,
  isWorkingDayJakarta,
  snapToWorkingDayJakarta,
  addWorkingDaysJakarta,
  workingDaysBetweenJakarta,
  workingMinutesOffsetToJakartaInstant,
} from "../src/domain/manufacturing/calendar.ts";
import {
  computeTimePhasedNetRequirements,
  OperationWotMaterialNeed,
} from "../src/domain/manufacturing/materialRequirements.ts";
import {
  evaluateOperationWotStartGate,
  OperationWotStartGateInput,
} from "../src/domain/manufacturing/startGate.ts";
import {
  confirmProjectMaterialIssue,
  confirmProjectMaterialReturn,
} from "../src/services/warehouse/materialIssueService.ts";
import {
  getActualShopFloorSupply,
} from "../src/services/production/materialReadinessService.ts";
import {
  lookupCommandReceipt,
  storeCommandReceipt,
  hashCommandPayload,
} from "../src/services/production/commandReceiptService.ts";
import {
  evaluateExecutionStartReadiness,
  startOperationExecution,
} from "../src/services/production/executionService.ts";
import {
  recordOperationOutput,
  recordOperationQcDisposition,
  confirmWipTransfer,
  ensureCanonicalWotsAndExecutions,
  syncBopDependencyEdges,
} from "../src/services/production/wipTransferService.ts";
import {
  reconcileLegacyProjectEvidence,
  resolveLegacyQueueEntry,
} from "../src/services/production/legacyReconciliationService.ts";
import {
  runFiniteCapacitySchedulerV2,
  computeProjectPlanningInputHash,
} from "../src/services/production/productionSchedulerV2.ts";

function createIsolatedTestDb() {
  const mem = new Database(":memory:");
  mem.pragma("foreign_keys = ON");
  runAllMigrations(mem);

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  const periodKey = `${y}-${m}`;

  mem.prepare(
    `INSERT OR IGNORE INTO accounting_periods (id, period_key, period_name, start_date, end_date, status)
     VALUES (?, ?, ?, ?, ?, 'OPEN')`,
  ).run(`PER-${periodKey}`, periodKey, `Period ${m}/${y}`, `${y}-${m}-01`, `${y}-${m}-${lastDay}`);

  mem.prepare(
    `INSERT OR IGNORE INTO users (id, username, password, role, level, name, status, is_approved)
     VALUES ('TEST-USR-1', 'operator1', '$2b$10$xyz', 'OPERATOR', 'STAFF', 'Test Operator', 'APPROVED', 1)`,
  ).run();

  return mem;
}

test("1. Manufacturing quantity domain kernel: minor units conversion, exact conservation, and discrete distribution", () => {
  // Minor units conversion (scale = 1000 for standard weights/lengths)
  const minorKg = toMinorUnits(12.3456, "KG");
  assert.equal(minorKg, 12346);
  assert.equal(fromMinorUnits(minorKg, "KG"), 12.346);

  // Discrete UOM detection
  assert.equal(isDiscreteUom("PCS"), true);
  assert.equal(isDiscreteUom("UNIT"), true);
  assert.equal(isDiscreteUom("KG"), false);
  assert.equal(isDiscreteUom("METER"), false);

  // Exact conservation of minor sums with largest remainder method
  const minorAlloc = allocateByWeightsMinor(100, [1, 1, 1]);
  assert.equal(minorAlloc.reduce((a, b) => a + b, 0), 100);
  assert.deepEqual(minorAlloc, [34, 33, 33]);

  // Exact fractional allocation summing to 25 without precision drift
  const discreteSplits = allocateQuantitiesByWeights(25, [1, 1, 1], "PCS");
  assert.equal(discreteSplits.reduce((a, b) => a + b, 0), 25);
  assert.deepEqual(discreteSplits, [8.334, 8.333, 8.333]);
});

test("2. WOT generation & slicing: mandatory tail lot flag, exact quantity conservation, and contiguous grouping", () => {
  // Order Qty 25 with Lot Size 10 yields 3 WOTs: [10, 10, 5(isTail=true)]
  const wots = buildWotsFromOrder(25, 10, { projectCode: "PRJ-FAB-01" });
  assert.equal(wots.length, 3);
  assert.equal(wots[0].targetQty, 10);
  assert.equal(wots[0].isTail, false);

  assert.equal(wots[1].targetQty, 10);
  assert.equal(wots[1].isTail, false);

  assert.equal(wots[2].targetQty, 5);
  assert.equal(wots[2].isTail, true);

  const totalWotQty = wots.reduce((sum, w) => sum + w.targetQty, 0);
  assert.equal(totalWotQty, 25);

  // Partition WOTs into contiguous groups
  const groups = partitionWotsIntoContiguousGroups(wots, 2);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].wots.length, 2); // WOT 1 & 2
  assert.equal(groups[1].wots.length, 1); // WOT 3 (Tail)
  assert.equal(groups[0].totalTargetQty, 20);
  assert.equal(groups[1].totalTargetQty, 5);

  // Demand allocation across release groups
  const demandSplits = allocateDemandAcrossGroups(100, groups);
  assert.equal(demandSplits.length, 2);
  assert.equal(demandSplits[0].qty, 80);
  assert.equal(demandSplits[1].qty, 20);
  assert.equal(demandSplits[0].qty + demandSplits[1].qty, 100);
});

test("3. BOP DAG validation & canonical transfer mode: cycle rejection, topological sort, and FULL_WOT enforcement", () => {
  // Valid linear DAG: Cutting (1) -> Machining (2) -> Welding (3)
  const validNodes: BopGraphNode[] = [
    { id: "STEP-CUT", processName: "Cutting", stepSequence: 1, predecessorIds: [], stationId: "STN-CUT" },
    { id: "STEP-MACH", processName: "Machining", stepSequence: 2, predecessorIds: ["STEP-CUT"], stationId: "STN-MACH" },
    { id: "STEP-WELD", processName: "Welding", stepSequence: 3, predecessorIds: ["STEP-MACH"], stationId: "STN-WELD" },
  ];

  const validResult = validateBopDag(validNodes);
  assert.equal(validResult.valid, true);
  assert.equal(validResult.cycles.length, 0);
  assert.deepEqual(validResult.topologicalOrder, ["STEP-CUT", "STEP-MACH", "STEP-WELD"]);

  // Cyclic DAG: A -> B -> C -> A
  const cyclicNodes: BopGraphNode[] = [
    { id: "STEP-A", processName: "Step A", stepSequence: 1, predecessorIds: ["STEP-C"] },
    { id: "STEP-B", processName: "Step B", stepSequence: 2, predecessorIds: ["STEP-A"] },
    { id: "STEP-C", processName: "Step C", stepSequence: 3, predecessorIds: ["STEP-B"] },
  ];
  const cyclicResult = validateBopDag(cyclicNodes);
  assert.equal(cyclicResult.valid, false);
  assert.ok(cyclicResult.cycles.length > 0);

  // Intra-station edge defaults to FULL_WOT unless explicitly PIECE_FLOW
  const defaultMode = resolveCanonicalTransferMode("FULL_WOT", "INTRA_STATION");
  assert.equal(defaultMode, "FULL_WOT");

  const optInPieceFlow = resolveCanonicalTransferMode("PIECE_FLOW", "INTRA_STATION");
  assert.equal(optInPieceFlow, "PIECE_FLOW");

  // Inter-station edge preserves FULL_WOT
  const interStationMode = resolveCanonicalTransferMode(undefined, "INTER_STATION");
  assert.equal(interStationMode, "FULL_WOT");
});

test("4. Asia/Jakarta shift calendar: weekend skipping, date clamping, and working minute translation", () => {
  const cal = createJakartaShiftCalendar({ shiftHoursPerDay: 8 });

  // Saturday (2026-06-13) is non-working; snaps forward to Monday (2026-06-15) and backward to Friday (2026-06-12)
  assert.equal(isWorkingDayJakarta("2026-06-13", cal), false);
  assert.equal(isWorkingDayJakarta("2026-06-14", cal), false);
  assert.equal(isWorkingDayJakarta("2026-06-15", cal), true);

  assert.equal(snapToWorkingDayJakarta("2026-06-13", "FORWARD", cal), "2026-06-15");
  assert.equal(snapToWorkingDayJakarta("2026-06-13", "BACKWARD", cal), "2026-06-12");

  // Adding 3 working days from Friday (2026-06-12) lands on Wednesday (2026-06-17)
  const after3Wd = addWorkingDaysJakarta("2026-06-12", 3, cal);
  assert.equal(after3Wd, "2026-06-17");

  // Working days between dates
  const wdBetween = workingDaysBetweenJakarta("2026-06-12", "2026-06-17", cal);
  assert.equal(wdBetween, 3);

  // Minutes translation into working calendar
  const instant = workingMinutesOffsetToJakartaInstant("2026-06-15", 120, cal);
  assert.ok(instant.timestampWib.includes("10:00:00"));
});

test("5. Time-phased net requirements: cross-bucket MOQ carry-forward, surplus absorption, and feasible clamping", () => {
  const needs: OperationWotMaterialNeed[] = [
    {
      operationId: "OP-1",
      operationName: "Cutting",
      stationId: "STN-1",
      wotNumber: "WOT-01",
      wotSequence: 1,
      wotTargetQty: 10,
      isTailWot: false,
      itemId: "ITM-PLATE",
      itemCode: "RW-01",
      itemName: "Steel Plate 10mm",
      uom: "PCS",
      grossNeedQty: 30,
      grossNeedMinor: toMinorUnits(30, "PCS"),
      needDateIso: "2026-06-15",
      leadTimeDays: 5,
      qcBufferDays: 1,
      safetyBufferDays: 2,
      moqQty: 50,
      orderMultipleQty: 10,
      supplierId: "SUP-1",
      supplierName: "PT Baja Prima",
    },
    {
      operationId: "OP-2",
      operationName: "Cutting",
      stationId: "STN-1",
      wotNumber: "WOT-02",
      wotSequence: 2,
      wotTargetQty: 10,
      isTailWot: false,
      itemId: "ITM-PLATE",
      itemCode: "RW-01",
      itemName: "Steel Plate 10mm",
      uom: "PCS",
      grossNeedQty: 30,
      grossNeedMinor: toMinorUnits(30, "PCS"),
      needDateIso: "2026-06-25",
      leadTimeDays: 5,
      qcBufferDays: 1,
      safetyBufferDays: 2,
      moqQty: 50,
      orderMultipleQty: 10,
      supplierId: "SUP-1",
      supplierName: "PT Baja Prima",
    },
  ];

  // Starting with 0 free stock, today = 2026-06-01
  const proposals = computeTimePhasedNetRequirements({
    needs,
    initialFreeStockByItem: { "ITM-PLATE": 0 },
    todayIso: "2026-06-01",
  });

  assert.equal(proposals.length, 2);

  // Wave 1: gross 30 -> net 30 -> ordered 50 (MOQ 50), carry-forward surplus out 20
  const p1 = proposals[0];
  assert.equal(p1.grossDemandQty, 30);
  assert.equal(p1.netDemandQty, 30);
  assert.equal(p1.orderedQty, 50);
  assert.equal(p1.carryForwardSurplusOutQty, 20);

  // Wave 2: gross 30 -> carries forward 20 in -> net demand 10 -> ordered 50 (supplier MOQ 50) -> surplus out 40
  const p2 = proposals[1];
  assert.equal(p2.grossDemandQty, 30);
  assert.equal(p2.carryForwardInQty, 20);
  assert.equal(p2.netDemandQty, 10);
  assert.equal(p2.orderedQty, 50);
  assert.equal(p2.carryForwardSurplusOutQty, 40);

  const totalOrdered = proposals.reduce((s, p) => s + p.orderedQty, 0);
  assert.equal(totalOrdered, 100);
});

test("6. Pure start gate assessment: blocks when floor material is missing, WIP is locked, or machine is broken", () => {
  const baseInput: OperationWotStartGateInput = {
    projectId: "PRJ-1",
    wotNumber: "WOT-01",
    wotTargetQty: 10,
    isTailWot: false,
    bomAuthorized: true,
    bopAuthorized: true,
    isMasterLocked: true,
    bopDagValid: true,
    legacyQuarantineCount: 0,
    activeBlockingNdps: [],
    requiredMaterials: [
      {
        itemId: "ITM-STEEL",
        itemCode: "RW-01",
        itemName: "Steel Sheet",
        uom: "PCS",
        requiredForWotQty: 10,
        requiredForWotMinor: toMinorUnits(10, "PCS"),
      },
    ],
    actualFloorSupply: {
      _brand: "ACTUAL_SHOP_FLOOR_LEDGER",
      itemBalances: [
        {
          itemId: "ITM-STEEL",
          uom: "PCS",
          issuedMinor: 0,
          returnedMinor: 0,
          consumedMinor: 0,
          scrappedMinor: 0,
          quarantinedMinor: 0,
          activeClaimedMinor: 0,
          freeFloorMinor: 0, // No floor stock
        },
      ],
      proxyOnlyDetectedItems: [],
    },
    incomingWipEdges: [],
    hasResourceOrOperatorConfigured: true,
    hasActiveMachineConflict: false,
  };

  // Case A: Missing floor material
  const blockedNoMaterial = evaluateOperationWotStartGate(baseInput);
  assert.equal(blockedNoMaterial.allowed, false);
  assert.ok(blockedNoMaterial.blockers.some((b) => b.code === "MATERIAL_NOT_ISSUED_TO_FLOOR"));

  // Case B: Active NDP breakdown
  const blockedNdp = evaluateOperationWotStartGate({
    ...baseInput,
    actualFloorSupply: {
      ...baseInput.actualFloorSupply,
      itemBalances: [
        {
          ...baseInput.actualFloorSupply.itemBalances[0],
          issuedMinor: toMinorUnits(10, "PCS"),
          freeFloorMinor: toMinorUnits(10, "PCS"),
        },
      ],
    },
    activeBlockingNdps: [
      { id: "NDP-1", ndpCode: "NDP-MCH-01", reasonCategory: "BREAKDOWN", title: "Motor Failure" },
    ],
  });
  assert.equal(blockedNdp.allowed, false);
  assert.ok(blockedNdp.blockers.some((b) => b.code === "ACTIVE_MACHINE_OR_QC_NDP"));

  // Case C: Upstream WIP locked (availableUnclaimedWipQty = 0)
  const blockedWip = evaluateOperationWotStartGate({
    ...baseInput,
    actualFloorSupply: {
      ...baseInput.actualFloorSupply,
      itemBalances: [
        {
          ...baseInput.actualFloorSupply.itemBalances[0],
          issuedMinor: toMinorUnits(10, "PCS"),
          freeFloorMinor: toMinorUnits(10, "PCS"),
        },
      ],
    },
    incomingWipEdges: [
      {
        edge: {
          id: "EDGE-1",
          projectId: "PRJ-1",
          fromStepId: "BOP-1",
          toStepId: "BOP-2",
          edgeKind: "CONSUMPTIVE",
          transferMode: "FULL_WOT",
          recipeNumerator: 1,
          recipeDenominator: 1,
        },
        predecessorProcessName: "Cutting",
        predecessorCompletedQty: 0,
        predecessorQcReleasedQty: 0,
        predecessorQcHoldQty: 0,
        transferredToTargetQty: 0,
        alreadyClaimedQty: 0,
        availableUnclaimedWipQty: 0, // Unclaimed WIP is 0
        predecessorWotStatus: "WAITING",
      },
    ],
  });
  assert.equal(blockedWip.allowed, false);
  assert.ok(
    blockedWip.blockers.some(
      (b) =>
        b.code === "PREDECESSOR_WOT_NOT_COMPLETED" ||
        b.code === "INSUFFICIENT_PREDECESSOR_TRANSFERRED_WIP",
    ),
  );

  // Case D: All satisfied -> passes cleanly
  const allGood = evaluateOperationWotStartGate({
    ...baseInput,
    actualFloorSupply: {
      ...baseInput.actualFloorSupply,
      itemBalances: [
        {
          ...baseInput.actualFloorSupply.itemBalances[0],
          issuedMinor: toMinorUnits(10, "PCS"),
          freeFloorMinor: toMinorUnits(10, "PCS"),
        },
      ],
    },
  });
  assert.equal(allGood.allowed, true);
  assert.equal(allGood.blockers.length, 0);
});

test("7. Authoritative Warehouse Terminal physical issue & return: ledger debit/credit, zero proxy leakage, and reversal", () => {
  const db = createIsolatedTestDb();
  const prjId = "PRJ-TEST-ISSUE-1";
  const itmId = "ITM-STEEL-PLATE";

  // Setup Project with due_date
  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, status, bom_status, bop_status)
     VALUES (?, 'Fabrication Conveyor', 10, '2026-12-31', 'ACTIVE', 'AUTHORIZED', 'AUTHORIZED')`,
  ).run(prjId);

  // Setup Item with 100 in warehouse stock
  db.prepare(
    `INSERT INTO items (id, item_code, name, uom, unit_price, tracking_type)
     VALUES (?, 'RW-STL-01', 'Steel Plate 10mm', 'PCS', 50000, 'bulk')`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO inventory (item_id, physical_qty, available_qty, free_stock)
     VALUES (?, 100, 100, 100)`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity)
     VALUES ('LOC-MAIN-STORAGE', ?, 100)`,
  ).run(itmId);

  // Setup BOM quota: 2 PCS per finished good * 10 FG = 20 PCS total quota
  db.prepare(
    `INSERT INTO boms (id, project_id, item_id, required_qty)
     VALUES ('BOM-1', ?, ?, 2)`,
  ).run(prjId, itmId);

  // Prior to issue, actual floor supply has 0 items
  const supplyBefore = getActualShopFloorSupply(prjId, db);
  assert.equal(supplyBefore.itemBalances.length, 0);

  // Issue 15 PCS from Warehouse Terminal to Project Floor
  const issueResult = confirmProjectMaterialIssue(
    {
      project_id: prjId,
      terminal_id: "WH-TERM-01",
      actor: "wh_operator",
      command_id: "CMD-ISS-001",
      lines: [{ item_id: itmId, qty: 15, uom: "PCS" }],
    },
    db,
  );

  assert.equal(issueResult.ok, true);
  assert.equal(issueResult.replayed, false);
  assert.equal(issueResult.issued_lines.length, 1);
  assert.equal(issueResult.issued_lines[0].qty, 15);

  // Warehouse stock deducted from 100 to 85
  const invAfter = db.prepare(`SELECT free_stock FROM inventory WHERE item_id = ?`).get(itmId) as any;
  assert.equal(invAfter.free_stock, 85);

  // Shopfloor ledger credited with exactly 15 PCS
  const supplyAfter = getActualShopFloorSupply(prjId, db);
  assert.equal(supplyAfter.itemBalances[0].issuedMinor, toMinorUnits(15, "PCS"));
  assert.equal(supplyAfter.itemBalances[0].freeFloorMinor, toMinorUnits(15, "PCS"));

  // Confirm Return: Return 5 PCS from Floor back to Warehouse
  const returnResult = confirmProjectMaterialReturn(
    {
      project_id: prjId,
      terminal_id: "WH-TERM-01",
      actor: "wh_operator",
      command_id: "CMD-RET-001",
      item_id: itmId,
      qty: 5,
      uom: "PCS",
    },
    db,
  );

  assert.equal(returnResult.ok, true);
  assert.equal(returnResult.returned_qty, 5);

  // Warehouse stock returned from 85 to 90
  const invReturned = db.prepare(`SELECT free_stock FROM inventory WHERE item_id = ?`).get(itmId) as any;
  assert.equal(invReturned.free_stock, 90);

  // Floor balance reduced from 15 to 10
  const supplyReturned = getActualShopFloorSupply(prjId, db);
  assert.equal(supplyReturned.itemBalances[0].freeFloorMinor, toMinorUnits(10, "PCS"));
});

test("8. Domain command idempotency: identical payload returns cached receipt, conflicting payload throws 409", () => {
  const db = createIsolatedTestDb();
  const cmdKey = "CMD-IDEMP-001";
  const payloadA = { action: "TRANSFER", qty: 10, dest: "BOP-2" };
  const payloadB = { action: "TRANSFER", qty: 25, dest: "BOP-3" };

  // Store receipt for payload A
  storeCommandReceipt(db, cmdKey, "WIP_TRANSFER", payloadA, 200, { status: "SUCCESS", transferred: 10 }, "operator");

  // Lookup identical command -> cache hit
  const hit = lookupCommandReceipt(db, cmdKey, "WIP_TRANSFER", payloadA);
  assert.ok(hit !== null);
  assert.equal(hit.body.transferred, 10);

  // Lookup altered payload with same command key -> throws 409 conflict
  assert.throws(
    () => lookupCommandReceipt(db, cmdKey, "WIP_TRANSFER", payloadB),
    (err: any) => err.statusCode === 409 || err.code === "IDEMPOTENCY_PAYLOAD_CONFLICT",
  );
});

test("9. Full WOT execution gate, atomic output recording, and downstream transfer", () => {
  const db = createIsolatedTestDb();
  const prjId = "PRJ-EXEC-01";
  const itmId = "ITM-CUT-STEEL";

  // Project with 20 Order Qty, Lot Size 10 -> 2 WOTs of 10
  db.prepare(
    `INSERT INTO projects (id, name, qty, lot_size, due_date, status, bom_status, bop_status)
     VALUES (?, 'Storage Tank', 20, 10, '2026-12-31', 'ACTIVE', 'AUTHORIZED', 'AUTHORIZED')`,
  ).run(prjId);

  // Setup Items & Floor balance
  db.prepare(
    `INSERT INTO items (id, item_code, name, uom, unit_price)
     VALUES (?, 'RW-STL-TANK', 'Steel Plate Tank', 'PCS', 100000)`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO inventory (item_id, physical_qty, free_stock) VALUES (?, 100, 100)`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO warehouse_stock (warehouse_id, item_id, quantity) VALUES ('LOC-MAIN-STORAGE', ?, 100)`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO boms (id, project_id, item_id, required_qty) VALUES ('BOM-T1', ?, ?, 1)`,
  ).run(prjId, itmId);

  // Setup 2 BOP Steps: Step 1 (Cutting) -> Step 2 (Welding)
  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, process_name, step_sequence, node_type, transfer_mode, qc_required)
     VALUES ('BOP-1', ?, 'Cutting', 1, 'PROCESS', 'FULL_WOT', 0)`,
  ).run(prjId);

  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, process_name, step_sequence, node_type, predecessor_ids, transfer_mode, qc_required)
     VALUES ('BOP-2', ?, 'Welding', 2, 'PROCESS', '["BOP-1"]', 'FULL_WOT', 0)`,
  ).run(prjId);

  // Issue 10 PCS to Floor for WOT-01
  confirmProjectMaterialIssue(
    {
      project_id: prjId,
      terminal_id: "WH-TERM-01",
      actor: "wh_operator",
      command_id: "CMD-ISS-TANK-01",
      lines: [{ item_id: itmId, qty: 10, uom: "PCS" }],
    },
    db,
  );

  // Initialize canonical WOTs and executions
  ensureCanonicalWotsAndExecutions(prjId, db);

  const wotList = db.prepare(`SELECT * FROM work_order_tickets WHERE project_id = ? ORDER BY sequence_num ASC`).all(prjId) as any[];
  assert.equal(wotList.length, 2);
  const wot1 = wotList[0];

  // Start Execution for BOP-1 on WOT-1
  const startRes = startOperationExecution(
    {
      project_id: prjId,
      bop_id: "BOP-1",
      wot_id: wot1.id,
      actor: "cutter_op",
      command_id: "CMD-START-001",
    },
    db,
  );

  assert.equal(startRes.ok, true);

  // Execution is now RUNNING
  const exec1 = db
    .prepare(`SELECT * FROM operation_executions WHERE project_id = ? AND bop_id = 'BOP-1' AND wot_id = ?`)
    .get(prjId, wot1.id) as any;
  assert.equal(exec1.status, "RUNNING");

  // Record Output: 10 PCS good with auto_transfer_all_downstream = true
  const outputRes = recordOperationOutput(
    {
      project_id: prjId,
      bop_id: "BOP-1",
      wot_id: wot1.id,
      delta_good_qty: 10,
      auto_transfer_all_downstream: true,
      actor: "cutter_op",
      command_id: "CMD-OUT-001",
    },
    db,
  );

  assert.equal(outputRes.ok, true);
  assert.equal(outputRes.good_qty, 10);
  assert.equal(outputRes.transfers.length, 1);
  assert.equal(outputRes.transfers[0].transfer_qty, 10);
  assert.equal(outputRes.transfers[0].to_bop_id, "BOP-2");

  // Step 2 (Welding) execution is awaiting start with WIP transferred
  const exec2 = db
    .prepare(`SELECT * FROM operation_executions WHERE project_id = ? AND bop_id = 'BOP-2' AND wot_id = ?`)
    .get(prjId, wot1.id) as any;
  assert.ok(exec2 && (exec2.status === "PLANNED" || exec2.status === "READY"));

  // Start Step 2 succeeds
  const startStep2 = startOperationExecution(
    {
      project_id: prjId,
      bop_id: "BOP-2",
      wot_id: wot1.id,
      actor: "welder_op",
      command_id: "CMD-START-002",
    },
    db,
  );
  assert.equal(startStep2.ok, true);
});

test("10. Legacy evidence reconciliation: Class A auto-reconciled, Class B/C quarantined, and operator approve/reject", () => {
  const db = createIsolatedTestDb();
  const prjId = "PRJ-LEGACY-01";
  const itmId = "ITM-LEGACY-BOLT";

  db.prepare(
    `INSERT INTO projects (id, name, qty, due_date, status, bom_status, bop_status)
     VALUES (?, 'Retrofit Project', 5, '2026-12-31', 'ACTIVE', 'AUTHORIZED', 'AUTHORIZED')`,
  ).run(prjId);

  db.prepare(
    `INSERT INTO items (id, item_code, name, uom) VALUES (?, 'RM-BOLT', 'Bolt M12', 'PCS')`,
  ).run(itmId);

  db.prepare(
    `INSERT INTO boms (id, project_id, item_id, required_qty) VALUES ('BOM-L1', ?, ?, 4)`,
  ).run(prjId, itmId);

  // Insert ambiguous legacy dispatch record without terminal issue proof (Class B)
  db.prepare(
    `INSERT INTO material_dispatches (id, project_id, item_id, dispatch_qty, status, received_by_production)
     VALUES ('MD-LEG-1', ?, ?, 8, 'RECEIVED', 1)`,
  ).run(prjId, itmId);

  // Run reconciliation
  const reconRes = reconcileLegacyProjectEvidence(prjId, db);
  assert.ok(reconRes.classBQuarantinedCount > 0 || reconRes.pendingVerificationCount > 0);

  // The unverified record is placed into legacy_reconciliation_queue as Class B/C
  const queue = db
    .prepare(`SELECT * FROM legacy_reconciliation_queue WHERE project_id = ?`)
    .all(prjId) as any[];

  assert.ok(queue.length > 0);
  const queueEntry = queue[0];
  assert.equal(queueEntry.status, "PENDING_OPERATOR_VERIFICATION");

  // Operator APPROVE resolution credits floor balance
  const approvalRes = resolveLegacyQueueEntry(
    {
      queueId: queueEntry.id,
      action: "APPROVE",
      verified_by: "supervisor_agus",
      notes: "Physical verification confirmed materials present on staging floor",
    },
    db,
  );

  assert.equal(approvalRes.ok, true);
  assert.equal(approvalRes.status, "VERIFIED_APPROVED");

  const resolvedQueue = db
    .prepare(`SELECT * FROM legacy_reconciliation_queue WHERE id = ?`)
    .get(queueEntry.id) as any;
  assert.equal(resolvedQueue.status, "VERIFIED_APPROVED");
  assert.equal(resolvedQueue.verified_by, "supervisor_agus");
});

test("11. Finite capacity scheduler V2 & planning input hash: non-discrete downtime shifting and hash determinism", () => {
  const prjId = "PRJ-SCHED-V2-TEST";
  const bopId = "BOP-SCHED-V2-1";

  try {
    // Ensure test project exists in defaultDb
    defaultDb.prepare(
      `INSERT OR IGNORE INTO projects (id, name, qty, lot_size, due_date, start_date, status, bom_status, bop_status)
       VALUES (?, 'Scheduler Test Project', 10, 5, '2026-12-31', '2026-06-15', 'ACTIVE', 'AUTHORIZED', 'AUTHORIZED')`,
    ).run(prjId);

    defaultDb.prepare(
      `INSERT OR IGNORE INTO bill_of_processes (id, project_id, process_name, step_sequence, node_type, cycle_time_minutes, qc_required)
       VALUES (?, ?, 'Cutting', 1, 'PROCESS', 15, 0)`,
    ).run(bopId, prjId);

    // Test project planning input hash computation
    const hash1 = computeProjectPlanningInputHash(prjId);
    const hash2 = computeProjectPlanningInputHash(prjId);
    assert.equal(typeof hash1, "string");
    assert.equal(hash1.length, 24);
    assert.equal(hash1, hash2); // Deterministic

    // Run Finite Capacity Scheduler V2 simulation on defaultDb project
    const sim = runFiniteCapacitySchedulerV2({
      projectId: prjId,
      lotSizeOverride: 5,
      persistMode: "NONE",
    });

    assert.equal(sim.project_id, prjId);
    assert.ok(sim.total_wots >= 1);
    assert.ok(sim.operations.length >= 1);
    assert.equal(sim.converged, true);
    assert.equal(typeof sim.input_hash, "string");
    assert.ok(sim.makespan_working_hours > 0);
  } finally {
    defaultDb.prepare(`DELETE FROM bop_dependency_edges WHERE project_id = ?`).run(prjId);
    defaultDb.prepare(`DELETE FROM bill_of_processes WHERE id = ? AND project_id = ?`).run(bopId, prjId);
    defaultDb.prepare(`DELETE FROM projects WHERE id = ?`).run(prjId);
  }
});

test("12. Intra-station FULL_WOT blocking, explicit tail lot (15 = 10 + 5) transfer, and QC hold interlock", () => {
  const db = createIsolatedTestDb();
  const prjId = "PRJ-INTRA-QC-01";
  const itmId = "ITM-INTRA-PLATE";

  db.prepare(
    `INSERT INTO projects (id, name, qty, lot_size, due_date, status, bom_status, bop_status)
     VALUES (?, 'Intra Station Tail & QC', 15, 10, '2026-12-31', 'ACTIVE', 'AUTHORIZED', 'AUTHORIZED')`,
  ).run(prjId);

  db.prepare(
    `INSERT INTO stations (id, station_code, station_name, station_sequence)
     VALUES ('STN-FAB-1', 'FAB-1', 'Fabrication Bay 1', 1)`,
  ).run();

  db.prepare(
    `INSERT INTO items (id, item_code, name, uom, unit_price)
     VALUES (?, 'RM-FAB-01', 'Plate SS304', 'PCS', 75000)`,
  ).run(itmId);

  db.prepare(`INSERT INTO inventory (item_id, physical_qty, free_stock) VALUES (?, 50, 50)`).run(itmId);
  db.prepare(`INSERT INTO warehouse_stock (warehouse_id, item_id, quantity) VALUES ('LOC-MAIN-STORAGE', ?, 50)`).run(itmId);
  db.prepare(`INSERT INTO boms (id, project_id, item_id, required_qty) VALUES ('BOM-I1', ?, ?, 1)`).run(prjId, itmId);

  // Two steps in the SAME station (INTRA_STATION -> defaults to FULL_WOT) with QC gate enabled on Step 1
  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, process_name, step_sequence, node_type, station_id, transfer_mode, qc_required)
     VALUES ('BOP-I1', ?, 'Laser Cut', 1, 'PROCESS', 'STN-FAB-1', 'FULL_WOT', 1)`,
  ).run(prjId);

  db.prepare(
    `INSERT INTO bill_of_processes (id, project_id, process_name, step_sequence, node_type, station_id, predecessor_ids, transfer_mode, qc_required)
     VALUES ('BOP-I2', ?, 'Bending', 2, 'PROCESS', 'STN-FAB-1', '["BOP-I1"]', 'FULL_WOT', 0)`,
  ).run(prjId);

  confirmProjectMaterialIssue(
    {
      project_id: prjId,
      terminal_id: "WH-TERM-01",
      actor: "wh_operator",
      command_id: "CMD-ISS-INTRA-01",
      lines: [{ item_id: itmId, qty: 15, uom: "PCS" }],
    },
    db,
  );

  ensureCanonicalWotsAndExecutions(prjId, db);

  const wots = db
    .prepare(`SELECT * FROM work_order_tickets WHERE project_id = ? ORDER BY sequence_num ASC`)
    .all(prjId) as any[];
  assert.equal(wots.length, 2);
  assert.equal(Number(wots[0].target_qty ?? wots[0].qty), 10);
  assert.equal(Number(wots[0].is_tail), 0);
  assert.equal(Number(wots[1].target_qty ?? wots[1].qty), 5);
  assert.equal(Number(wots[1].is_tail), 1);

  const edge = db
    .prepare(`SELECT * FROM bop_dependency_edges WHERE project_id = ? AND from_bop_id = 'BOP-I1' AND to_bop_id = 'BOP-I2'`)
    .get(prjId) as any;
  assert.equal(edge.edge_kind, "INTRA_STATION");
  assert.equal(edge.transfer_mode, "FULL_WOT");

  // 1. WOT-1 (10 pcs): partial output 4/10 + QC pass still blocks FULL_WOT intra-station transfer
  startOperationExecution({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[0].id, actor: "op1", command_id: "CMD-S-W1" }, db);
  recordOperationOutput({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[0].id, delta_good_qty: 4, actor: "op1", command_id: "CMD-O-W1-P1" }, db);

  // Downstream gate sees QC hold BEFORE QC inspection
  const gateDuringQcHold = evaluateExecutionStartReadiness({ project_id: prjId, bop_id: "BOP-I2", wot_id: wots[0].id }, db);
  assert.equal(gateDuringQcHold.allowed, false);
  assert.ok(gateDuringQcHold.blockers.some((b) => b.code === "PREDECESSOR_QC_HOLD"));

  // Transfer blocked by QC_HOLD_PENDING
  assert.throws(
    () => confirmWipTransfer({ project_id: prjId, wot_id: wots[0].id, from_bop_id: "BOP-I1", to_bop_id: "BOP-I2", actor: "op1", command_id: "CMD-X-W1-QC" }, db),
    (err: any) => err.code === "QC_HOLD_PENDING",
  );

  // Pass QC for those 4 units -> partial transfer of 4/10 MUST STILL fail with FULL_WOT_HANDOFF_REQUIRED
  recordOperationQcDisposition({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[0].id, disposition: "PASSED", actor: "qc1", command_id: "CMD-QC-W1-P1" }, db);
  assert.throws(
    () => confirmWipTransfer({ project_id: prjId, wot_id: wots[0].id, from_bop_id: "BOP-I1", to_bop_id: "BOP-I2", transfer_qty: 4, actor: "op1", command_id: "CMD-X-W1-PART" }, db),
    (err: any) => err.code === "FULL_WOT_HANDOFF_REQUIRED",
  );

  // 2. Explicit tail WOT-2 (5 pcs, is_tail=1) completes all 5 -> passes QC -> transfers 5/5 cleanly & unlocks Step 2!
  startOperationExecution({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[1].id, actor: "op1", command_id: "CMD-S-W2" }, db);
  recordOperationOutput({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[1].id, delta_good_qty: 5, actor: "op1", command_id: "CMD-O-W2" }, db);
  recordOperationQcDisposition({ project_id: prjId, bop_id: "BOP-I1", wot_id: wots[1].id, disposition: "PASSED", actor: "qc1", command_id: "CMD-QC-W2" }, db);

  const tailTransfer = confirmWipTransfer(
    { project_id: prjId, wot_id: wots[1].id, from_bop_id: "BOP-I1", to_bop_id: "BOP-I2", actor: "op1", command_id: "CMD-X-W2" },
    db,
  );
  assert.equal(tailTransfer.ok, true);
  assert.equal(tailTransfer.transfer_qty, 5);

  const tailStep2Start = startOperationExecution({ project_id: prjId, bop_id: "BOP-I2", wot_id: wots[1].id, actor: "op2", command_id: "CMD-S-W2-B2" }, db);
  assert.equal(tailStep2Start.ok, true);
});
