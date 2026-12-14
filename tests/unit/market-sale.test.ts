// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import { designOffers, ID_FILTER_MAX, productOffers, saleFilter, saleModeOf } from "../../lib/market/sale";
import type { BuildListing, StoreProduct } from "../../lib/market/types";

function product(id: string, resourceId: string | undefined, stock: number, amount: number | null = 10): StoreProduct {
  return {
    id,
    title: id,
    metadata: resourceId ? { interfacer_resource_id: resourceId } : {},
    variants: [
      {
        id: `var_${id}`,
        inventory_quantity: stock,
        calculated_price: amount == null ? undefined : { calculated_amount: amount },
      } as any,
    ],
  };
}

function listing(designId: string, total: number | null, active = true, compatible = true): BuildListing {
  return {
    id: `bl_${designId}_${total}`,
    service_id: "svc",
    service_name: "svc",
    provider_person_id: "p",
    location: { country_code: "it", city: "Roma" },
    design_id: designId,
    design_name: designId,
    base_price_eur: 0,
    per_unit_price_eur: 0,
    lead_days: 3,
    quantity: 1,
    total_eur: total,
    active,
    compatible,
    revision: 1,
  };
}

test("saleModeOf: only on/off are filters, anything else means all", () => {
  assert.equal(saleModeOf("on"), "on");
  assert.equal(saleModeOf("off"), "off");
  assert.equal(saleModeOf(undefined), "all");
  assert.equal(saleModeOf("yes"), "all");
  assert.equal(saleModeOf(["on", "off"]), "on");
});

test("productOffers: a product is on sale only with a resource id and stock left", () => {
  const offers = productOffers([product("a", "res_a", 2, 120), product("b", "res_b", 0), product("c", undefined, 5)]);
  assert.deepEqual(Object.keys(offers), ["res_a"]);
  assert.deepEqual(offers.res_a, { resourceId: "res_a", amount: 120, stock: 2 });
});

test("productOffers: two listings of one resource keep the cheapest price and add up the stock", () => {
  const offers = productOffers([product("a", "res_a", 1, 90), product("b", "res_a", 3, 70)]);
  assert.deepEqual(offers.res_a, { resourceId: "res_a", amount: 70, stock: 4 });
});

test("designOffers: only active, compatible build listings count; 'from' is the cheapest known total", () => {
  const offers = designOffers([
    listing("d1", 50),
    listing("d1", 40),
    listing("d1", null),
    listing("d1", 10, false),
    listing("d2", 30, true, false),
  ]);
  assert.deepEqual(Object.keys(offers), ["d1"]);
  assert.deepEqual(offers.d1, { designId: "d1", from: 40, makers: 3 });
});

test("saleFilter: all adds nothing", () => {
  assert.deepEqual(saleFilter("all", ["x"]), { filter: {}, empty: false });
});

test("saleFilter: on narrows the catalog to the ids on sale, or to nothing", () => {
  assert.deepEqual(saleFilter("on", ["x", "y"]), { filter: { id: ["x", "y"] }, empty: false });
  assert.deepEqual(saleFilter("on", []), { filter: {}, empty: true });
});

test("saleFilter: off leaves the ids on sale out, or keeps the whole catalog", () => {
  assert.deepEqual(saleFilter("off", ["x"]), { filter: { notId: ["x"] }, empty: false });
  assert.deepEqual(saleFilter("off", []), { filter: {}, empty: false });
});

test("saleFilter: never sends more ids than Zenflows accepts in one list", () => {
  const ids = Array.from({ length: ID_FILTER_MAX + 5 }, (_, i) => `r${i}`);
  assert.equal(saleFilter("on", ids).filter.id?.length, ID_FILTER_MAX);
  assert.equal(saleFilter("off", ids).filter.notId?.length, ID_FILTER_MAX);
});
