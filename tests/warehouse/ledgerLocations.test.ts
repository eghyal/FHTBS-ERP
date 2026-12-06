import test from "node:test";
import assert from "node:assert/strict";
import { createInMemoryWarehouseDb, seedBulkItem } from "./testHelper.ts";
import {
  intakeGrnToLocations,
  consumeStockWithLocation,
  returnStockWithLocation,
} from "../../src/services/warehouse/ledgerLocationService.ts";
import { locationService } from "../../src/services/warehouse/locationService.ts";
import { inventoryService } from "../../src/services/inventoryService.ts";

test("Fase 2.1: intakeGrnToLocations enforces IQC gate and records incoming->storage location trail", () => {
  const db = createInMemoryWarehouseDb();
  const itemId = seedBulkItem(db, { id: "ITM-GRN-1", code: "RW - GRN - 001", qty: 0 });

  const rack = locationService.createLocation(
    {
      parent_id: "LOC-MAIN-STORAGE",
      code: "MAIN-RACK-A1",
      name: "Rack A1 Fasteners",
      location_type: "rack",
      actor: { id: "usr-wh", role: "WAREHOUSE" },
    },
    db,
  );

  // Pending QC GRN must be blocked by ISA-95 Gate
  db.prepare(
    `INSERT INTO grns (id, po_id, received_date, qc_status, iqc_verified)
     VALUES ('GRN-PENDING', 'PO-1', '2026-11-28', 'PASSED', 0)`,
  ).run();
  db.prepare(
    `INSERT INTO grn_items (id, grn_id, item_id, qty_received, qty_passed, qty_rejected)
     VALUES ('GI-P1', 'GRN-PENDING', ?, 25, 0, 0)`,
  ).run(itemId);

  assert.throws(
    () =>
      intakeGrnToLocations(
        { grn_id: "GRN-PENDING", target_location_id: rack.id, recorded_by: "wh@erp.local" },
        db,
      ),
    (err: any) => err.status === 400 && String(err.code).startsWith("ISA95_"),
  );

  // Verified GRN puts away cleanly into target rack
  db.prepare(
    `INSERT INTO grns (id, po_id, received_date, qc_status, iqc_verified)
     VALUES ('GRN-PASS', 'PO-2', '2026-11-28', 'PASSED', 1)`,
  ).run();
  db.prepare(
    `INSERT INTO grn_items (id, grn_id, item_id, qty_received, qty_passed, qty_rejected)
     VALUES ('GI-OK1', 'GRN-PASS', ?, 30, 30, 0)`,
  ).run(itemId);

  const res = intakeGrnToLocations(
    { grn_id: "GRN-PASS", target_location_id: rack.id, recorded_by: "wh@erp.local" },
    db,
  );

  assert.equal(res.createdLabels.length, 1);
  assert.equal(res.createdLabels[0].location_id, rack.id);

  const labelRow = db
    .prepare("SELECT * FROM inventory_labels WHERE grn_id = 'GRN-PASS'")
    .get() as any;
  assert.equal(labelRow.location_id, rack.id);
  assert.equal(labelRow.current_qty, 30);

  const wsRow = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
    .get(rack.id, itemId) as { quantity: number };
  assert.equal(wsRow.quantity, 30);

  const mov = db
    .prepare("SELECT * FROM stock_movements WHERE reference_id = 'GRN-PASS'")
    .get() as any;
  assert.equal(mov.type, "GRN");
  assert.equal(mov.qty, 30);
  assert.equal(mov.from_location_id, "LOC-MAIN-INCOMING");
  assert.equal(mov.to_location_id, rack.id);
  assert.equal(mov.reason_code, "GRN_PUTAWAY");
});

test("Fase 2.2: consumeStockWithLocation and returnStockWithLocation write WIP/Storage location trails & sync warehouse_stock", () => {
  const db = createInMemoryWarehouseDb();
  const itemId = seedBulkItem(db, {
    id: "ITM-CONSUME-1",
    code: "RW - CNS - 001",
    qty: 60,
    locationId: "LOC-MAIN-STORAGE",
  });

  // Setup project BOM & consumption schema subset so BOM limit passes
  db.exec(`
    ALTER TABLE projects ADD COLUMN qty REAL DEFAULT 1;
    CREATE TABLE boms (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      required_qty REAL NOT NULL,
      received_by_production REAL DEFAULT 0
    );
    CREATE TABLE bom_item_consumption (
      id TEXT PRIMARY KEY,
      bom_id TEXT UNIQUE NOT NULL,
      qty_consumed REAL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.prepare(
    `INSERT INTO boms (id, project_id, item_id, required_qty) VALUES ('BOM-1', 'PRJ-TEST-1', ?, 50)`,
  ).run(itemId);

  const consumeRes = consumeStockWithLocation(
    {
      item_id: itemId,
      qty: 15,
      project_id: "PRJ-TEST-1",
      recorded_by: "prod@erp.local",
    },
    db,
  );

  assert.equal(consumeRes.fromLocationId, "LOC-MAIN-STORAGE");
  assert.equal(consumeRes.toLocationId, "LOC-MAIN-WIP");

  const wsAfterConsume = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = 'LOC-MAIN-STORAGE' AND item_id = ?")
    .get(itemId) as { quantity: number };
  assert.equal(wsAfterConsume.quantity, 45);

  const consumeMov = db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(consumeRes.movementId) as any;
  assert.equal(consumeMov.type, "CONSUMPTION");
  assert.equal(consumeMov.qty, -15);
  assert.equal(consumeMov.from_location_id, "LOC-MAIN-STORAGE");
  assert.equal(consumeMov.to_location_id, "LOC-MAIN-WIP");
  assert.equal(consumeMov.reason_code, "PRODUCTION_CONSUME");

  // Return 5 unused back from WIP to Storage
  const returnRes = returnStockWithLocation(
    {
      item_id: itemId,
      qty: 5,
      project_id: "PRJ-TEST-1",
      recorded_by: "prod@erp.local",
    },
    db,
  );

  assert.equal(returnRes.fromLocationId, "LOC-MAIN-WIP");
  assert.equal(returnRes.toLocationId, "LOC-MAIN-STORAGE");

  const wsAfterReturn = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = 'LOC-MAIN-STORAGE' AND item_id = ?")
    .get(itemId) as { quantity: number };
  assert.equal(wsAfterReturn.quantity, 50);

  const invAfterReturn = db
    .prepare("SELECT free_stock FROM inventory WHERE item_id = ?")
    .get(itemId) as { free_stock: number };
  assert.equal(invAfterReturn.free_stock, 50);

  const returnMov = db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(returnRes.movementId) as any;
  assert.equal(returnMov.type, "RETURN");
  assert.equal(returnMov.qty, 5);
  assert.equal(returnMov.from_location_id, "LOC-MAIN-WIP");
  assert.equal(returnMov.to_location_id, "LOC-MAIN-STORAGE");
  assert.equal(returnMov.reason_code, "PRODUCTION_RETURN");
});

test("Fase 2.3: adjustStock populates location columns and updates warehouse_stock", async () => {
  const db = createInMemoryWarehouseDb();
  const itemId = seedBulkItem(db, {
    id: "ITM-ADJ-1",
    code: "RW - ADJ - 001",
    qty: 20,
    price: 0,
    locationId: "LOC-MAIN-STORAGE",
  });

  await inventoryService.adjustStock(
    {
      item_id: itemId,
      warehouse_id: "LOC-MAIN-STORAGE",
      adjustment_type: "DECREASE",
      quantity: 4,
      reason: "Cycle Count Shortage",
    },
    "fc@erp.local",
    db,
  );

  const ws = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = 'LOC-MAIN-STORAGE' AND item_id = ?")
    .get(itemId) as { quantity: number };
  assert.equal(ws.quantity, 16);

  const mov = db
    .prepare("SELECT * FROM stock_movements WHERE item_id = ? AND type = 'ADJUSTMENT'")
    .get(itemId) as any;
  assert.equal(mov.qty, -4);
  assert.equal(mov.from_location_id, "LOC-MAIN-STORAGE");
  assert.equal(mov.to_location_id, null);
});
