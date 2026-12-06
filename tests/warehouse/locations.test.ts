import test from "node:test";
import assert from "node:assert/strict";
import { locationService, WarehouseDomainError } from "../../src/services/warehouse/locationService.ts";
import { inventoryService } from "../../src/services/inventoryService.ts";
import { createInMemoryWarehouseDb, seedBulkItem } from "./testHelper.ts";

test("1. createLocation builds 4-level hierarchy (warehouse > zone > rack > bin) and getLocationTree aggregates descendants", () => {
  const db = createInMemoryWarehouseDb();

  const wh = locationService.createLocation(
    { code: "WH-EAST", name: "East Annex Warehouse", location_type: "warehouse", actor: { id: "USR-1", role: "ADMIN" } },
    db,
  );
  const zone = locationService.createLocation(
    { parent_id: wh.id, code: "ZN-A", name: "Zone A", location_type: "zone", actor: { id: "USR-1", role: "ADMIN" } },
    db,
  );
  const rack = locationService.createLocation(
    { parent_id: zone.id, code: "RK-01", name: "Rack 01", location_type: "rack", actor: { id: "USR-1", role: "ADMIN" } },
    db,
  );
  const bin = locationService.createLocation(
    { parent_id: rack.id, code: "BN-01A", name: "Bin 01A", location_type: "bin", actor: { id: "USR-1", role: "WAREHOUSE" } },
    db,
  );

  seedBulkItem(db, { id: "ITM-STEEL-A", code: "RW-STL-101", qty: 40, locationId: bin.id });

  const tree = locationService.getLocationTree(db);
  const whNode = tree.find((n) => n.id === wh.id);
  assert.ok(whNode, "Root warehouse node must exist in tree");
  assert.equal(whNode.total_item_count, 1);
  assert.equal(whNode.total_qty, 40);
  assert.equal(whNode.children[0].id, zone.id);
  assert.equal(whNode.children[0].children[0].id, rack.id);
  assert.equal(whNode.children[0].children[0].children[0].id, bin.id);
  assert.equal(whNode.children[0].children[0].children[0].direct_qty_total, 40);

  const contents = locationService.getLocationContents(wh.id, {}, db);
  assert.equal(contents.total, 1);
  assert.equal(contents.items[0].location_id, bin.id);
  assert.equal(contents.items[0].derived_status, "Available");
});

test("2. updateLocation rejects circular parent references (400 CIRCULAR_LOCATION_REFERENCE)", () => {
  const db = createInMemoryWarehouseDb();

  const zone = locationService.createLocation(
    { parent_id: "MAIN", code: "ZN-CYC", name: "Cycle Zone", location_type: "zone", actor: { id: "U1", role: "ADMIN" } },
    db,
  );
  const rack = locationService.createLocation(
    { parent_id: zone.id, code: "RK-CYC", name: "Cycle Rack", location_type: "rack", actor: { id: "U1", role: "ADMIN" } },
    db,
  );
  const bin = locationService.createLocation(
    { parent_id: rack.id, code: "BN-CYC", name: "Cycle Bin", location_type: "bin", actor: { id: "U1", role: "ADMIN" } },
    db,
  );

  assert.throws(
    () => locationService.updateLocation(zone.id, { parent_id: zone.id, actor: { id: "U1", role: "ADMIN" } }, db),
    (err: any) => err instanceof WarehouseDomainError && err.status === 400 && err.code === "CIRCULAR_LOCATION_REFERENCE",
  );

  assert.throws(
    () => locationService.updateLocation(zone.id, { parent_id: bin.id, actor: { id: "U1", role: "ADMIN" } }, db),
    (err: any) => err instanceof WarehouseDomainError && err.status === 400 && err.code === "CIRCULAR_LOCATION_REFERENCE",
  );
});

test("3. softDeleteLocation rejects non-empty location (409 LOCATION_NOT_EMPTY) and succeeds when empty", () => {
  const db = createInMemoryWarehouseDb();

  const rack = locationService.createLocation(
    { parent_id: "LOC-MAIN-STORAGE", code: "RK-DEL", name: "Temp Rack", location_type: "rack", actor: { id: "U1", role: "FC" } },
    db,
  );
  const bin = locationService.createLocation(
    { parent_id: rack.id, code: "BN-DEL", name: "Temp Bin", location_type: "bin", actor: { id: "U1", role: "FC" } },
    db,
  );

  // Parent with active child cannot be deleted
  assert.throws(
    () => locationService.softDeleteLocation(rack.id, { id: "U1", role: "FC" }, db),
    (err: any) => err instanceof WarehouseDomainError && err.status === 409 && err.code === "LOCATION_NOT_EMPTY",
  );

  // Put stock into bin -> cannot delete bin
  seedBulkItem(db, { id: "ITM-HOLD-1", code: "RW-HLD-001", qty: 5, locationId: bin.id });
  assert.throws(
    () => locationService.softDeleteLocation(bin.id, { id: "U1", role: "FC" }, db),
    (err: any) => err instanceof WarehouseDomainError && err.status === 409 && err.code === "LOCATION_NOT_EMPTY",
  );

  // Clear stock to 0 -> soft-delete bin succeeds, then soft-delete rack succeeds
  db.prepare("UPDATE warehouse_stock SET quantity = 0 WHERE warehouse_id = ?").run(bin.id);
  const deletedBin = locationService.softDeleteLocation(bin.id, { id: "U1", role: "FC" }, db);
  assert.ok(deletedBin.deleted_at);

  const deletedRack = locationService.softDeleteLocation(rack.id, { id: "U1", role: "FC" }, db);
  assert.ok(deletedRack.deleted_at);
});

test("4. transferStock moves partial bulk qty and records TRANSFER stock_movement with from/to location_id and outbox", async () => {
  const db = createInMemoryWarehouseDb();
  const rackA = locationService.createLocation(
    { parent_id: "LOC-MAIN-STORAGE", code: "RK-A1", name: "Rack A1", location_type: "rack", actor: { id: "U1", role: "WAREHOUSE" } },
    db,
  );
  const itemId = seedBulkItem(db, { id: "ITM-TRF-1", code: "RW-TRF-001", qty: 50, locationId: "LOC-MAIN-STORAGE" });

  const res = await inventoryService.transferStock(
    {
      item_id: itemId,
      from_location_id: "LOC-MAIN-STORAGE",
      to_location_id: rackA.id,
      qty: 18,
      reference_no: "PUTAWAY-001",
      reason_code: "BIN_PUTAWAY",
    },
    { id: "WH-1", username: "wh_staff", role: "WAREHOUSE" },
    db,
  );

  assert.equal(res.qty, 18);
  assert.equal(res.from_location_id, "LOC-MAIN-STORAGE");
  assert.equal(res.to_location_id, rackA.id);

  const srcRow = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
    .get("LOC-MAIN-STORAGE", itemId) as { quantity: number };
  const dstRow = db
    .prepare("SELECT quantity FROM warehouse_stock WHERE warehouse_id = ? AND item_id = ?")
    .get(rackA.id, itemId) as { quantity: number };

  assert.equal(srcRow.quantity, 32);
  assert.equal(dstRow.quantity, 18);

  const mv = db
    .prepare("SELECT * FROM stock_movements WHERE id = ?")
    .get(res.transfer_id) as any;
  assert.equal(mv.type, "TRANSFER");
  assert.equal(mv.qty, 18);
  assert.equal(mv.from_location_id, "LOC-MAIN-STORAGE");
  assert.equal(mv.to_location_id, rackA.id);
  assert.equal(mv.reason_code, "BIN_PUTAWAY");

  const outbox = db
    .prepare("SELECT * FROM outbox_events WHERE aggregate_id = ?")
    .get(res.transfer_id) as any;
  assert.equal(outbox.destination, "BOTH");
});

test("5. transferStock rejects qty > balance (409 INSUFFICIENT_STOCK) and same location (400 SAME_LOCATION)", async () => {
  const db = createInMemoryWarehouseDb();
  const itemId = seedBulkItem(db, { id: "ITM-ERR-1", code: "RW-ERR-001", qty: 10, locationId: "LOC-MAIN-STORAGE" });

  await assert.rejects(
    () =>
      inventoryService.transferStock(
        {
          item_id: itemId,
          from_location_id: "LOC-MAIN-STORAGE",
          to_location_id: "LOC-MAIN-STORAGE",
          qty: 5,
          reference_no: "REF-SAME",
        },
        { id: "WH-1", role: "WAREHOUSE" },
        db,
      ),
    (err: any) => err instanceof WarehouseDomainError && err.status === 400 && err.code === "SAME_LOCATION",
  );

  await assert.rejects(
    () =>
      inventoryService.transferStock(
        {
          item_id: itemId,
          from_location_id: "LOC-MAIN-STORAGE",
          to_location_id: "LOC-MAIN-WIP",
          qty: 25,
          reference_no: "REF-OVER",
        },
        { id: "WH-1", role: "WAREHOUSE" },
        db,
      ),
    (err: any) => err instanceof WarehouseDomainError && err.status === 409 && err.code === "INSUFFICIENT_STOCK",
  );
});

test("6. transferStock blocks WAREHOUSE moving out of quarantine (403) and allows QA_QC; enforces GRN IQC gate from incoming", async () => {
  const db = createInMemoryWarehouseDb();
  const itemId = seedBulkItem(db, { id: "ITM-QC-1", code: "RW-QC-001", qty: 15, locationId: "LOC-MAIN-QUARANTINE" });

  await assert.rejects(
    () =>
      inventoryService.transferStock(
        {
          item_id: itemId,
          from_location_id: "LOC-MAIN-QUARANTINE",
          to_location_id: "LOC-MAIN-STORAGE",
          qty: 10,
          reference_no: "QC-REL-01",
        },
        { id: "WH-1", username: "wh_user", role: "WAREHOUSE" },
        db,
      ),
    (err: any) => err instanceof WarehouseDomainError && err.status === 403 && err.code === "QUARANTINE_RELEASE_FORBIDDEN",
  );

  const released = await inventoryService.transferStock(
    {
      item_id: itemId,
      from_location_id: "LOC-MAIN-QUARANTINE",
      to_location_id: "LOC-MAIN-STORAGE",
      qty: 10,
      reference_no: "QC-REL-02",
      reason_code: "IQC_RELEASED",
    },
    { id: "QC-1", username: "qa_officer", role: "QA_QC" },
    db,
  );
  assert.equal(released.qty, 10);

  // Verify GRN putaway gate parity from incoming location
  db.prepare(`INSERT INTO warehouse_stock (warehouse_id, item_id, quantity) VALUES ('LOC-MAIN-INCOMING', ?, 20)`).run(itemId);
  db.prepare(`INSERT INTO grns (id, po_id, received_date, qc_status, iqc_verified) VALUES ('GRN-PEND-1', 'PO-1', '2026-11-28', 'CONDITIONAL', 0)`).run();
  db.prepare(`INSERT INTO grn_items (id, grn_id, item_id, qty_received, qty_passed) VALUES ('GI-1', 'GRN-PEND-1', ?, 20, 0)`).run(itemId);

  await assert.rejects(
    () =>
      inventoryService.transferStock(
        {
          item_id: itemId,
          from_location_id: "LOC-MAIN-INCOMING",
          to_location_id: "LOC-MAIN-STORAGE",
          qty: 20,
          reference_no: "PUT-GRN-PEND",
          grn_id: "GRN-PEND-1",
        },
        { id: "WH-1", username: "wh_user", role: "WAREHOUSE" },
        db,
      ),
    (err: any) => err instanceof WarehouseDomainError && err.code === "ISA95_IQC_PENDING",
  );
});
