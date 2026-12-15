import test from "node:test";
import assert from "node:assert/strict";
import {
  addWorkingDaysIso,
  applyLotSizingRule,
  evaluateProcurementReconciliation,
  resolveClampedItemDeliveryDate,
  resolveItemUnitPrice,
  snapToWorkingDayIso,
  splitWaveQuantities,
  suggestOptimalWaveCount,
} from "../src/utils/procurementCalculator.ts";
import {
  buildStampStudioUrl,
  normalizeStampIntent,
  parseStampStudioQuery,
  resolveStampModeForIntent,
} from "../src/services/documentStampHandoff.ts";
import {
  describePageTarget,
  parsePageRangeSpec,
  resolveEffectiveSelectedPages,
  resolveStampTokens,
} from "../src/utils/stampPlacementUtils.ts";

test("1. SSOT Pricing marks unpriced material as RFQ with zero hardcoded fallback", () => {
  const unpriced = resolveItemUnitPrice("ITM-UNPRICED", []);
  assert.equal(unpriced.unit_price, 0);
  assert.equal(unpriced.is_rfq, true);
  assert.equal(unpriced.price_source, "RFQ_UNPRICED");
  assert.equal(unpriced.remark, "RFQ (Request for Quotation)");

  const priced = resolveItemUnitPrice(
    "ITM-STEEL-10",
    [
      {
        item_id: "ITM-STEEL-10",
        supplier_id: "SUP-A",
        supplier_name: "PT Baja Prima",
        unit_price: 85000,
        min_qty: 1,
        is_preferred: false,
      },
      {
        item_id: "ITM-STEEL-10",
        supplier_id: "SUP-B",
        supplier_name: "PT Logam Nusantara",
        unit_price: 82000,
        min_qty: 10,
        moq: 10,
        order_multiple: 5,
        is_preferred: true,
        lead_time_days: 6,
      },
    ],
    null,
    25,
    "2026-06-15",
  );

  assert.equal(priced.is_rfq, false);
  assert.equal(priced.price_source, "SUPPLIER_PRICE_MATRIX");
  assert.equal(priced.unit_price, 82000);
  assert.equal(priced.supplier_id, "SUP-B");
  assert.equal(priced.lead_time_days, 6);
  assert.equal(priced.moq, 10);
});

test("2. Procurement calendar & lot-sizing enforce Monday-Friday clamping and integer splits", () => {
  // Saturday 2026-06-13 snaps NEXT to Monday 2026-06-15 and PREV to Friday 2026-06-12
  assert.equal(snapToWorkingDayIso("2026-06-13", "NEXT"), "2026-06-15");
  assert.equal(snapToWorkingDayIso("2026-06-13", "PREV"), "2026-06-12");

  // Adding 5 working days from Monday 2026-06-15 lands on Monday 2026-06-22
  assert.equal(addWorkingDaysIso("2026-06-15", 5), "2026-06-22");

  // Delivery clamping never produces an order date prior to todayIso
  const clamped = resolveClampedItemDeliveryDate({
    productionNeedDate: "2026-06-18",
    bufferWorkingDays: 3,
    leadTimeDays: 10,
    todayIso: "2026-06-15",
  });
  assert.equal(clamped.is_expedite_required, true);
  assert.equal(clamped.feasible_order_date, "2026-06-15");
  assert.equal(clamped.is_bottleneck, true);
  assert.equal(clamped.bottleneck_severity, "CRITICAL");

  // MOQ + Order Multiple rounding & integer UOM wave splitting
  const lot = applyLotSizingRule({
    netQtyRaw: 17,
    policy: "MOQ_MULTIPLE",
    moqRaw: 20,
    orderMultipleRaw: 5,
  });
  assert.equal(lot.orderedQty, 20);
  assert.equal(lot.surplusQty, 3);

  const splits = splitWaveQuantities(10, 3, "INTEGER");
  assert.deepEqual(splits, [4, 3, 3]);
  assert.equal(
    splits.reduce((a, b) => a + b, 0),
    10,
  );
});

test("3. Procurement reconciliation and wave optimizer validate 100% baseline match", () => {
  const optimal = suggestOptimalWaveCount({
    projectQty: 40,
    masterLotSize: 10,
    totalLeadTimeDays: 5,
    stationCount: 5,
    bomItemsCount: 18,
    workingDaysUntilNeed: 25,
  });
  assert.ok(optimal.optimalWaveCount >= 2);
  assert.equal(optimal.strategyMode, "TACTICAL_TWO_WAVE");

  const balancedSummary = evaluateProcurementReconciliation([
    {
      wave_number: 1,
      station_focus: "Cutting",
      items: [
        {
          item_id: "ITM-1",
          item_code: "RM-001",
          item_name: "Plate 3mm",
          uom: "PCS",
          total_project_qty: 10,
          allocated_wave_qty: 4,
          lot_sizing_policy: "LOT_FOR_LOT",
        },
      ],
    },
    {
      wave_number: 2,
      station_focus: "Assembly",
      items: [
        {
          item_id: "ITM-1",
          item_code: "RM-001",
          item_name: "Plate 3mm",
          uom: "PCS",
          total_project_qty: 10,
          allocated_wave_qty: 6,
          lot_sizing_policy: "LOT_FOR_LOT",
        },
      ],
    },
  ]);

  assert.equal(balancedSummary.isFullyReconciled, true);
  assert.equal(balancedSummary.unbalancedCount, 0);

  const fractionalErrorSummary = evaluateProcurementReconciliation([
    {
      wave_number: 1,
      items: [
        {
          item_id: "ITM-2",
          item_code: "RM-002",
          item_name: "Bolt M8",
          uom: "PCS",
          total_project_qty: 5,
          allocated_wave_qty: 2.5,
        },
      ],
    },
  ]);
  assert.equal(fractionalErrorSummary.isFullyReconciled, false);
  assert.equal(fractionalErrorSummary.unbalancedCount, 1);
});

test("4. Workspace <-> Stamp Studio handoff URL serialization, intent mapping, and security", () => {
  assert.equal(normalizeStampIntent("sign"), "SIGN");
  assert.equal(normalizeStampIntent("unknown"), "STAMP");
  assert.equal(resolveStampModeForIntent("APPROVE", false), "AUTHORIZED");
  assert.equal(resolveStampModeForIntent("SIGN", false), "DIRECT");
  assert.equal(resolveStampModeForIntent("STAMP", true), "AUTHORIZED");

  const url = buildStampStudioUrl({
    document_id: "DOC-101",
    document_code: "WS-2026-101",
    file_ref: "ASSET-999",
    file_name: "WS-2026-101.pdf",
    title: "Production Work Order",
    intent: "WATERMARK",
    required_approvers: ["PLANT_MANAGER"],
    return_url: "/document-workspace",
    batch_ids: ["DOC-101", "DOC-102"],
  });

  const qs = url.split("?")[1] || "";
  const parsed = parseStampStudioQuery(new URLSearchParams(qs));
  assert.equal(parsed.workspaceDocId, "DOC-101");
  assert.equal(parsed.workspaceDocCode, "WS-2026-101");
  assert.equal(parsed.assetId, "ASSET-999");
  assert.equal(parsed.intent, "WATERMARK");
  assert.equal(parsed.mode, "DIRECT");
  assert.equal(parsed.returnUrl, "/document-workspace");
  assert.deepEqual(parsed.batchIds, ["DOC-101", "DOC-102"]);

  // Reject unsafe external returnUrl redirects
  const unsafe = parseStampStudioQuery(
    new URLSearchParams("returnUrl=https://evil.example.com"),
  );
  assert.equal(unsafe.returnUrl, null);
});

test("5. Stamp placement page range parser and dynamic token resolver", () => {
  const rangeOk = parsePageRangeSpec("1, 3-5, 8", 10);
  assert.equal(rangeOk.valid, true);
  assert.deepEqual(rangeOk.pages, [1, 3, 4, 5, 8]);

  const rangeBad = parsePageRangeSpec("5-2", 10);
  assert.equal(rangeBad.valid, false);

  assert.deepEqual(
    resolveEffectiveSelectedPages(
      { pageTargetMode: "ODD", applyToAll: false, pageNumber: 1 },
      5,
    ),
    [1, 3, 5],
  );
  assert.equal(
    describePageTarget(
      { pageTargetMode: "ALL", applyToAll: true, pageNumber: 1 },
      4,
    ),
    "All (4 pg)",
  );

  const rendered = resolveStampTokens("APPROVED {DOC_CODE} PG {PAGE}/{TOTAL_PAGES} BY {USER}", {
    pageNumber: 2,
    totalPages: 6,
    documentCode: "PO-2026-088",
    actorName: "budi.santoso",
    now: new Date("2026-06-15T10:30:00Z"),
  });
  assert.equal(rendered, "APPROVED PO-2026-088 PG 2/6 BY BUDI.SANTOSO");
});
