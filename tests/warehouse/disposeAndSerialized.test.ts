import test from "node:test";
import assert from "node:assert/strict";
import { createInMemoryWarehouseDb, seedBulkItem } from "./testHelper.ts";
import { inventoryService } from "../../src/services/inventoryService.ts";
import { locationService } from "../../src/services/warehouse/locationService.ts";

test("Fase 3.7: Serialized asset registration & single-unit transfer updates only target instance", async () => {
  const db = createInMemoryWarehouseDb();

  db.prepare(
    `INSERT INTO items (id, item_code, name, type, uom, unit_price, tracking_type)
     VALUES ('ITM-MCH-1', 'MC - HDP - 001', 'Hydraulic Press 100T', 'MACHINE', 'UNIT', 25000000, 'serialized')`,
  ).run();
  db.prepare(
    `INSERT INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock)
     VALUES ('ITM-MCH-1', 2, 0, 2, 2, 0)`,
  ).run();

  const unit1 = await inventoryService.registerItemInstance(
    {
      item_id: "ITM-MCH-1",
      serial_number: "SN-HDP-001",
      asset_code: "AST-001",
      location_id: "LOC-MAIN-STORAGE",
    },
    { id: "usr-wh", role: "WAREHOUSE" },
    db,
  );
  const unit2 = await inventoryService.registerItemInstance(
    {
      item_id: "ITM-MCH-1",
      serial_number: "SN-HDP-002",
      asset_code: "AST-002",
      location_id: "LOC-MAIN-STORAGE",
    },
    { id: "usr-wh", role: "WAREHOUSE" },
    db,
  );

  // Move only unit1 from Storage to WIP
  await inventoryService.transferStock(
    {
      item_id: "ITM-MCH-1",
      from_location_id: "LOC-MAIN-STORAGE",
      to_location_id: "LOC-MAIN-WIP",
      qty: 1,
      serial_or_lot_id: unit1.id,
      reference_no: "WO-PRESS-01",
      reason_code: "DEPLOY_TO_SHOPFLOOR",
    },
    { id: "usr-wh", role: "WAREHOUSE" },
    db,
  );

  const u1After = db.prepare("SELECT * FROM item_instances WHERE id = ?").get(unit1.id) as any;
  const u2After = db.prepare("SELECT * FROM item_instances WHERE id = ?").get(unit2.id) as any;
  assert.equal(u1After.location_id, "LOC-MAIN-WIP");
  assert.equal(u2After.location_id, "LOC-MAIN-STORAGE");

  const wipContents = locationService.getLocationContents("LOC-MAIN-WIP", {}, db);
  assert.equal(wipContents.items.length, 1);
  assert.equal(wipContents.items[0].serial_number, "SN-HDP-001");
});

test("Fase 3.8: disposeStock requires reason_code, marks serialized/bulk SCRAP/DISPOSE, and posts balanced GL write-off", async () => {
  const db = createInMemoryWarehouseDb();
  const bulkId = seedBulkItem(db, {
    id: "ITM-SCRAP-1",
    code: "RW - SCR - 001",
    qty: 50,
    price: 10000,
    locationId: "LOC-MAIN-STORAGE",
  });

  // 1. Missing reason_code rejected (400 REASON_REQUIRED)
  await assert.rejects(
    () =>
      inventoryService.disposeStock(
        {
          item_id: bulkId,
          location_id: "LOC-MAIN-STORAGE",
          qty: 5,
          movement_type: "SCRAP",
          reason_code: "   ",
          reference_no: "SCR-DOC-01",
        },
        { id: "usr-qa", role: "QA_QC" },
        db,
      ),
    (err: any) => err.status === 400 && err.code === "REASON_REQUIRED",
  );

  // 2. Execute bulk SCRAP of 5 units @ 10,000 = 50,000 write-off
  const bulkDisposeRes = await inventoryService.disposeStock(
    {
      item_id: bulkId,
      location_id: "LOC-MAIN-STORAGE",
      qty: 5,
      movement_type: "SCRAP",
      reason_code: "CORROSION_DAMAGE",
      reference_no: "SCR-DOC-01",
    },
    { id: "usr-qa", role: "QA_QC" },
    db,
  );

  assert.equal(bulkDisposeRes.qty, 5);
  assert.equal(bulkDisposeRes.disposal_value, 50000);
  assert.ok(bulkDisposeRes.journal_entry_number);

  const wsAfter = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = 'LOC-MAIN-STORAGE' AND item_id = ?")
    .get(bulkId) as { quantity: number };
  assert.equal(wsAfter.quantity, 45);

  const movRow = db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(bulkDisposeRes.movement_id) as any;
  assert.equal(movRow.type, "SCRAP");
  assert.equal(movRow.qty, -5);
  assert.equal(movRow.from_location_id, "LOC-MAIN-STORAGE");
  assert.equal(movRow.to_location_id, null);
  assert.equal(movRow.reason_code, "CORROSION_DAMAGE");

  // Verify GL balanced entry (Dr 5101 / Cr 1104 = 50,000)
  const je = db
    .prepare("SELECT * FROM journal_entries WHERE reference_id = ?")
    .get(bulkDisposeRes.movement_id) as any;
  assert.ok(je);
  assert.equal(je.total_debit, 50000);
  assert.equal(je.total_credit, 50000);

  const jeLines = db
    .prepare("SELECT * FROM journal_entry_lines WHERE entry_id = ? ORDER BY debit DESC")
    .all(je.id) as any[];
  assert.equal(jeLines.length, 2);
  assert.equal(jeLines[0].account_code, "5101");
  assert.equal(jeLines[0].debit, 50000);
  assert.equal(jeLines[1].account_code, "1104");
  assert.equal(jeLines[1].credit, 50000);

  // 3. Serialized DISPOSE marks instance as 'disposed' with disposed_at and removes from active tree
  db.prepare(
    `INSERT INTO items (id, item_code, name, type, uom, unit_price, tracking_type)
     VALUES ('ITM-TOL-9', 'TL - CUT - 009', 'Plasma Cutter', 'TOOL', 'UNIT', 4500000, 'serialized')`,
  ).run();
  db.prepare(
    `INSERT INTO inventory (item_id, physical_qty, reserved_qty, available_qty, free_stock, allocated_stock)
     VALUES ('ITM-TOL-9', 1, 0, 1, 1, 0)`,
  ).run();

  const inst = await inventoryService.registerItemInstance(
    {
      item_id: "ITM-TOL-9",
      serial_number: "SN-PLASMA-09",
      location_id: "LOC-MAIN-QUARANTINE",
    },
    { id: "usr-qa", role: "QA_QC" },
    db,
  );

  await inventoryService.disposeStock(
    {
      item_id: "ITM-TOL-9",
      location_id: "LOC-MAIN-QUARANTINE",
      qty: 1,
      instance_id: inst.id,
      movement_type: "DISPOSE",
      reason_code: "BEYOND_REPAIR",
      reference_no: "DSP-DOC-09",
    },
    { id: "usr-fc", role: "FC" },
    db,
  );

  const instAfter = db.prepare("SELECT * FROM item_instances WHERE id = ?").get(inst.id) as any;
  assert.equal(instAfter.status, "disposed");
  assert.equal(instAfter.reason_code, "BEYOND_REPAIR");
  assert.ok(instAfter.disposed_at);

  const qContents = locationService.getLocationContents("LOC-MAIN-QUARANTINE", {}, db);
  assert.equal(qContents.items.length, 0);
});

test("Fase 3.9: softDeleteItem blocks deletion when movement history exists, allows clean soft-delete otherwise", async () => {
  const db = createInMemoryWarehouseDb();
  const itemWithHistory = seedBulkItem(db, {
    id: "ITM-HIST-1",
    code: "RW - HST - 001",
    qty: 10,
    locationId: "LOC-MAIN-STORAGE",
  });

  await inventoryService.disposeStock(
    {
      item_id: itemWithHistory,
      location_id: "LOC-MAIN-STORAGE",
      qty: 10,
      movement_type: "SCRAP",
      reason_code: "EXPIRED",
      reference_no: "SCR-HIST-1",
    },
    { id: "usr-fc", role: "FC" },
    db,
  );

  await assert.rejects(
    () => inventoryService.softDeleteItem(itemWithHistory, { id: "usr-fc", role: "FC" }, db),
    (err: any) => err.status === 409 && err.code === "ITEM_HAS_MOVEMENT_HISTORY",
  );

  const unusedItem = seedBulkItem(db, {
    id: "ITM-UNUSED-1",
    code: "RW - UNU - 001",
    qty: 0,
    locationId: "LOC-MAIN-STORAGE",
  });

  const delRes = await inventoryService.softDeleteItem(
    unusedItem,
    { id: "usr-fc", role: "FC" },
    db,
  );
  assert.equal(delRes.success, true);

  const row = db.prepare("SELECT deleted_at FROM items WHERE id = ?").get(unusedItem) as any;
  assert.ok(row.deleted_at);
});
