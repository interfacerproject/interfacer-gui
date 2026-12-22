// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  badNumbers,
  chargedWhen,
  eur,
  fitChecks,
  initials,
  isServiceOrder,
  listingUnits,
  listingsOnSale,
  maxOnSale,
  num,
  orderKind,
  orderPaidEur,
  orderResourceId,
  orderStage,
  orderTitle,
  orderUpcoming,
  parseRejection,
  processLabel,
  receiptIds,
  sellerEarned,
  unitCount,
} from "../../lib/market/format";
import type { ListingBinding, Order, Receipt, SellerDashboard, SellerOrder } from "../../lib/market/types";

const req = {
  process: ["fdm_3d_print"],
  materials: ["PETG"],
  max_dimensions_mm: { x: 120, y: 80, z: 60 },
  tolerance_mm: 0.3,
  quantity: 2,
};
const cap = {
  processes: ["fdm_3d_print"],
  materials: ["PETG", "PLA"],
  build_volume_mm: { x: 220, y: 220, z: 250 },
  min_tolerance_mm: 0.2,
};

test("money and fabrication terms read like the canvas", () => {
  assert.equal(eur(14.5), "€14.50");
  assert.equal(eur(1249), "€1,249.00");
  assert.equal(processLabel("fdm_3d_print"), "FDM 3D printing");
  assert.equal(processLabel("water_jet"), "water jet");
  assert.equal(initials("Officina Cavour"), "OC");
  assert.equal(initials("srfsh"), "SR");
});

test("fit checks list every requirement and whether the maker meets it", () => {
  assert.deepEqual(
    fitChecks(req, cap).map(c => [c.key, c.label, c.ok]),
    [
      ["process", "FDM", true],
      ["material", "PETG", true],
      ["size", "220 × 220 × 250 mm", true],
      ["tolerance", "± 0.2 mm", true],
    ]
  );
  const small = { ...cap, materials: ["PLA"], build_volume_mm: { x: 100, y: 220, z: 250 }, min_tolerance_mm: 0.5 };
  assert.deepEqual(
    fitChecks(req, small).map(c => c.ok),
    [true, false, false, false]
  );
});

test("Medusa rejection reasons become short labelled reasons; unknown ones stay visible", () => {
  assert.deepEqual(
    parseRejection(
      "missing_material: PETG; too_big: x requires 300mm > 250mm; tolerance: service 0.5mm > required 0.3mm"
    ),
    [
      { kind: "material", detail: "PETG" },
      { kind: "size", detail: "300 mm > 250 mm" },
      { kind: "tolerance", detail: "± 0.5 > ± 0.3 mm" },
    ]
  );
  assert.deepEqual(parseRejection("wrong_process: missing laser_cutting"), [
    { kind: "process", detail: "Laser cutting" },
  ]);
  assert.deepEqual(parseRejection("catalog_owner_changed"), [{ kind: "unavailable", detail: "catalog_owner_changed" }]);
});

const paid = { payment_collections: [{ payments: [{ captured_at: "2026-11-09T10:42:00Z" }] }] };

test("orders: kind and resource come from the line metadata Medusa stamped at checkout", () => {
  const build: Order = {
    id: "order_1",
    items: [
      { id: "i", metadata: { interfacer_build: { design_id: "D1", service_id: "S1", quote_id: "q", quantity: 2 } } },
    ],
  };
  const stock: Order = { id: "order_2", items: [{ id: "i", metadata: { interfacer_resource_id: "R1" } }] };
  assert.equal(orderKind(build), "build");
  assert.equal(orderResourceId(build), "D1");
  assert.equal(orderKind(stock), "stock");
  assert.equal(orderResourceId(stock), "R1");
});

test("orders: a service sold on its own is told from a product, before and after it is delivered", () => {
  const stock: Order = { id: "order_2", items: [{ id: "i", metadata: { interfacer_resource_id: "R1" } }] };
  const build: Order = { id: "order_1", items: [{ id: "i", metadata: { interfacer_build: { design_id: "D1" } } }] };
  const delivered = { action: "deliverService" } as Receipt;
  assert.equal(isServiceOrder(stock, null, "SPEC_SERVICE", "SPEC_SERVICE"), true);
  assert.equal(isServiceOrder(stock, delivered), true);
  assert.equal(isServiceOrder(stock, null, "SPEC_PRODUCT", "SPEC_SERVICE"), false);
  assert.equal(isServiceOrder(stock, null, undefined, undefined), false);
  assert.equal(isServiceOrder(build, null, "SPEC_SERVICE", "SPEC_SERVICE"), false);
});

test("receipts: the recorded event is named for what it is", () => {
  const r = (action: string) => ({ action, zenflows_event_id: "E1", zenflows_sync: { status: "done" } } as Receipt);
  assert.deepEqual(receiptIds(r("transfer")), [["transfer", "E1"]]);
  assert.deepEqual(receiptIds(r("deliverService")), [["deliverService", "E1"]]);
});

test("numbers as people type them: a decimal comma is a decimal point; a typo is caught, not signed", () => {
  assert.equal(num("1,50"), 1.5);
  assert.equal(num(" 12 "), 12);
  assert.ok(Number.isNaN(num("0.30.2")));
  assert.ok(Number.isNaN(num("")));
  assert.deepEqual(badNumbers({ X: "140", Tolerance: "0.30.2", Pieces: "", Fee: "-1", Unit: "1,5" }), [
    "Tolerance",
    "Pieces",
    "Fee",
  ]);
});

test("earned: what was charged, less what was refunded", () => {
  const o = (captured: boolean, total_eur: number, refunded_eur?: number) =>
    ({ captured, total_eur, refunded_eur } as unknown as SellerOrder);
  assert.equal(sellerEarned([o(true, 64, 64), o(true, 30, 5), o(false, 48)]), 25);
});

test("products on sale: a listing whose one unit was ordered is not on sale, unless that order was cancelled", () => {
  const l = (id: string) => ({ id, catalog_resource_id: "R" + id } as unknown as ListingBinding);
  const o = (listing_id: string, status: string) =>
    ({ id: "o" + listing_id, kind: "stock", listing_id, status } as unknown as SellerOrder);
  const dash = {
    listings: [l("1"), l("2"), l("3")],
    orders: [o("1", "pending"), o("2", "canceled")],
  } as unknown as SellerDashboard;
  assert.deepEqual(
    listingsOnSale(dash).map(x => x.id),
    ["2", "3"]
  );
  assert.deepEqual(listingsOnSale(null), []);
});

test("products on sale: with stock, a listing is on sale while it has units available", () => {
  const l = (id: string, stock: ListingBinding["stock"]) => ({ id, stock } as unknown as ListingBinding);
  const dash = {
    listings: [
      l("1", { stocked: 3, reserved: 1, available: 2 }),
      l("2", { stocked: 2, reserved: 2, available: 0 }),
      l("3", null),
    ],
    orders: [{ id: "o1", kind: "stock", listing_id: "1", status: "pending" }],
  } as unknown as SellerDashboard;
  assert.deepEqual(
    listingsOnSale(dash).map(x => x.id),
    ["1"]
  );
});

test("listing units: on sale and paid from the stock, handed over from delivered orders", () => {
  const listing = { id: "L", stock: { stocked: 5, reserved: 2, available: 3 } } as unknown as ListingBinding;
  const o = (id: string, quantity: number, delivered: boolean, status = "pending") =>
    ({
      id,
      kind: "stock",
      listing_id: "L",
      quantity,
      status,
      receipt: delivered ? {} : null,
    } as unknown as SellerOrder);
  const orders = [
    o("a", 2, false),
    o("b", 4, true),
    o("c", 1, true, "canceled"),
    { ...o("d", 9, true), listing_id: "X" },
  ];
  assert.deepEqual(listingUnits(listing, orders as SellerOrder[]), { available: 3, reserved: 2, sold: 4 });
  // Older servers: one unit, taken by an order.
  const legacy = { id: "L" } as unknown as ListingBinding;
  assert.deepEqual(listingUnits(legacy, []), { available: 1, reserved: 0, sold: 0 });
  assert.deepEqual(listingUnits(legacy, [o("a", 1, false)]), { available: 0, reserved: 1, sold: 0 });
});

test("unit counts: whole numbers within bounds; the most on sale is on-hand less what buyers wait for", () => {
  assert.equal(unitCount("3", 1, 5), 3);
  assert.equal(unitCount(" 0 ", 0, 5), 0);
  assert.equal(unitCount("0", 1, 5), null);
  assert.equal(unitCount("6", 1, 5), null);
  assert.equal(unitCount("1,5", 0, 5), null);
  assert.equal(unitCount("", 0, 5), null);
  assert.equal(unitCount("abc"), null);
  assert.equal(maxOnSale(5, 2), 3);
  assert.equal(maxOnSale(2.7, 0), 2);
  assert.equal(maxOnSale(1, 3), 0);
  assert.equal(maxOnSale(undefined, 1), undefined);
});

test("order stage: a card authorised at checkout is paid; a cancelled order says so", () => {
  // Stripe products: the payment is authorised at checkout and captured at delivery.
  const authorised = { payment_collections: [{ payments: [{ captured_at: null, canceled_at: null }] }] };
  assert.equal(orderStage({ id: "o", ...authorised }, null), "paid");
  const released = {
    payment_collections: [{ payments: [{ captured_at: null, canceled_at: "2026-11-27T00:00:00Z" }] }],
  };
  assert.equal(orderStage({ id: "o", ...released }, null), "placed");
  assert.equal(orderStage({ id: "o", status: "canceled", ...released }, null), "canceled");
  assert.equal(orderStage({ id: "o", payment_collections: [{ payments: [] }] }, null), "placed");
});

test("order stage: placed → paid → made (record syncing) → recorded", () => {
  const receipt = { id: "r", zenflows_sync: { status: "pending" } } as unknown as Receipt;
  assert.equal(orderStage({ id: "o" }, null), "placed");
  assert.equal(orderStage({ id: "o", ...paid }, null), "paid");
  assert.equal(orderStage({ id: "o", ...paid }, receipt), "made");
  assert.equal(
    orderStage({ id: "o", ...paid }, { ...receipt, zenflows_sync: { status: "done" } } as unknown as Receipt),
    "recorded"
  );
  assert.equal(orderStage({ id: "o", ...paid }, { id: "r" } as unknown as Receipt), "recorded", "local-only receipt");
});

test("withOnhand updates the on-hand count of one resource only", async () => {
  const { withOnhand } = await import("../../lib/market/format");
  const list = [
    { id: "a", name: "A", onhandQuantity: { hasNumericalValue: "1" } },
    { id: "b", name: "B", onhandQuantity: { hasNumericalValue: "2" } },
  ];
  const next = withOnhand(list, "b", 9);
  assert.deepEqual(next[1].onhandQuantity, { hasNumericalValue: 9 });
  assert.equal(next[0], list[0]);
  assert.deepEqual(list[1].onhandQuantity, { hasNumericalValue: "2" });
});

test("addUnitsRefusal says why Zenflows refused new units", async () => {
  const { addUnitsRefusal } = await import("../../lib/market/format");
  const t = (k: string, o?: Record<string, unknown>) => (o ? `${k}|${JSON.stringify(o)}` : k);
  const gqlError = (message: string) => Object.assign(new Error("addUnits failed"), { graphQLErrors: [{ message }] });
  assert.equal(
    addUnitsRefusal(gqlError("you don't have ownership over this resource"), t),
    "You no longer hold this product in Interfacer."
  );
  assert.equal(
    addUnitsRefusal(gqlError("you can't produce into a container resource"), t),
    "Units can't be added to a product that contains other resources or is contained in one."
  );
  assert.match(addUnitsRefusal(new Error("network down"), t), /^Could not add units: \{\{reason\}\}\|.*network down/);
});

test("onhandRefusal: the buyer learns the seller holds fewer units, and that nothing was charged (#969)", async () => {
  const { onhandRefusal } = await import("../../lib/market/format");
  const t = (k: string, o?: Record<string, unknown>) => (o ? `${k}|${JSON.stringify(o)}` : k);
  assert.equal(
    onhandRefusal("stock_exceeds_onhand: at most 2 available", t),
    'The seller now has only {{count}} available. Lower the quantity and try again.|{"count":2}'
  );
  assert.equal(
    onhandRefusal("stock_exceeds_onhand: at most 0 available", t),
    "The seller no longer has this product. Nothing was charged."
  );
  assert.equal(
    onhandRefusal("catalog_owner_required", t),
    "The seller no longer has this product. Nothing was charged."
  );
  assert.equal(onhandRefusal("self_purchase_forbidden", t), null);
});

test("milestoneRefusal: why a delivery was refused, before any capture (#969, #970)", async () => {
  const { milestoneRefusal } = await import("../../lib/market/format");
  const t = (k: string, o?: Record<string, unknown>) => (o ? `${k}|${JSON.stringify(o)}` : k);
  assert.match(milestoneRefusal("listing_resource_unavailable", t), /^You no longer hold enough/);
  assert.match(milestoneRefusal("catalog_owner_required", t), /^You no longer hold this product/);
  assert.equal(
    milestoneRefusal("zenflows_mapping_required: zenflows_unit_required", t),
    'This handover can\'t be recorded in Interfacer ({{detail}}). Nothing was charged; tell the marketplace operator.|{"detail":"zenflows_unit_required"}'
  );
  assert.equal(milestoneRefusal("seller_order_required", t), "seller_order_required");
});

test("what the buyer paid does not shrink when money comes back", () => {
  // Medusa takes refunds off order.total; the payment keeps what was charged.
  const refunded = {
    total: 25,
    payment_collections: [{ payments: [{ amount: 30, captured_at: "2026-11-27T00:00:00Z", canceled_at: null }] }],
  };
  assert.equal(orderPaidEur({ id: "o", ...refunded }), 30);
  // Declined or cancelled before capture: the bank released the money.
  const released = [{ payments: [{ amount: 48, captured_at: null, canceled_at: "2026-11-27T00:00:00Z" }] }];
  assert.equal(orderPaidEur({ id: "o", total: 48, payment_collections: released }), 0);
  // No payment, or no amounts, in the answer: the order's own total.
  assert.equal(orderPaidEur({ id: "o", total: 48 }), 48);
  assert.equal(orderPaidEur({ id: "o", total: 48, payment_collections: [{ payments: [{ captured_at: "x" }] }] }), 48);
  assert.equal(orderPaidEur({ id: "o" }), null);
});

test("a cancelled order has nothing coming next", () => {
  const paid = { payment_collections: [{ payments: [{ captured_at: "2026-11-27T00:00:00Z", canceled_at: null }] }] };
  const receipt = (status: string) => ({ zenflows_sync: { status } } as Receipt);
  assert.equal(orderUpcoming({ id: "o", ...paid }, null), "handover");
  assert.equal(orderUpcoming({ id: "o", status: "canceled", ...paid }, null), null);
  assert.equal(orderUpcoming({ id: "o", ...paid }, receipt("pending")), "record");
  assert.equal(orderUpcoming({ id: "o", ...paid }, receipt("done")), null);
});

test("an order of several units says how many", () => {
  const line = (quantity?: number) => [{ id: "i", title: "Aurora", quantity }] as Order["items"];
  assert.equal(orderTitle({ id: "o", items: line(2) }, "Aurora"), "2 × Aurora");
  assert.equal(orderTitle({ id: "o", items: line(1) }, "Aurora"), "Aurora");
  assert.equal(orderTitle({ id: "o", items: line() }, "Aurora"), "Aurora");
  assert.equal(orderTitle({ id: "o" }, "Aurora"), "Aurora");
});

test("a booking and a build are charged with the order; a product when the seller delivers it", () => {
  assert.equal(chargedWhen("stock", "service"), "order");
  assert.equal(chargedWhen("build"), "order");
  assert.equal(chargedWhen("stock", "product"), "delivery");
  assert.equal(chargedWhen("stock"), "delivery");
});
