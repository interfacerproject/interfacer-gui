// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarketClient } from "../../lib/market/client";
import { MarketError } from "../../lib/market/types";

const SCENE = {
  label: "demo",
  run: "run1",
  email: "buyer@demo.local",
  password: "demo-pass",
  buyer_person_id: "person_buyer",
  customer_id: "cus_1",
  context: { publishable_key: "pk_test", region_id: "reg_1", sales_channel_id: "sc_1" },
  products: [{ product_id: "prod_1", variant_id: "var_1", listing_id: "lst_1", resource_id: "res_1", dpp_id: "dpp_1" }],
};

// Records every request and replies from a scripted map keyed by "METHOD path"
// (path without query string). Missing routes throw, so a wrong call fails loudly.
function scriptedFetch(routes: Record<string, { status?: number; body: unknown; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: unknown }> = [];
  const fetchImpl = async (url: string, init: any = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const path = url.split("?")[0];
    calls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    const key = `${method} ${path}`;
    const r = routes[key];
    if (!r) throw new Error(`unscripted request: ${key}`);
    const status = r.status ?? 200;
    return {
      status,
      ok: status < 400,
      headers: { get: (k: string) => (r.headers ?? {})[k.toLowerCase()] ?? null },
      json: async () => r.body,
      text: async () => JSON.stringify(r.body),
    } as any;
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

test("connect loads the scene then logs the demo customer in for a bearer token", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok_abc" } },
  });
  const client = createMarketClient({ fetchImpl });
  const res = await client.connect();
  assert.equal(res.ok, true);
  assert.equal(calls[0].url, "/api/market/market/store/config");
  assert.equal(calls[1].url, "/api/market/auth/customer/emailpass");
  assert.deepEqual(calls[1].body, { email: SCENE.email, password: SCENE.password });
});

test("after connect, store calls carry the publishable key and bearer token", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok_abc" } },
    "GET /api/market/store/products": { body: { products: [] } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  await client.catalog();
  const products = calls.find(c => c.url.startsWith("/api/market/store/products"))!;
  assert.equal(products.headers["x-publishable-api-key"], "pk_test");
  assert.equal(products.headers["Authorization"] ?? products.headers["authorization"], "Bearer tok_abc");
});

test("signed() fetches a fresh envelope then calls the write with the X-Interfacer-Auth header", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok_abc" } },
    "POST /api/market/dev/store/sign": { body: { header: "ENVELOPE_B64", auth: {} } },
    "POST /api/market/market/orders/order_1/deliver": {
      body: { receipt: { id: "rcpt_1", action: "transfer" } },
    },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.markMilestone("stock", "order_1");
  assert.equal(out.ok, true);
  const sign = calls.find(c => c.url === "/api/market/dev/store/sign")!;
  assert.deepEqual(sign.body, { action: "deliver", orderId: "order_1" });
  const write = calls.find(c => c.url === "/api/market/market/orders/order_1/deliver")!;
  assert.equal(write.headers["X-Interfacer-Auth"] ?? write.headers["x-interfacer-auth"], "ENVELOPE_B64");
});

test("a produce milestone routes to build-orders/:id/produce", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "t" } },
    "POST /api/market/dev/store/sign": { body: { header: "E" } },
    "POST /api/market/market/build-orders/bo_1/produce": { body: { receipt: { id: "r", action: "produce" } } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.markMilestone("build", "bo_1");
  assert.equal(out.ok, true);
  assert.ok(calls.some(c => c.url === "/api/market/market/build-orders/bo_1/produce"));
});

test("retrySync advances the sync with an empty body, unsigned, then returns this order's refreshed receipt", async () => {
  const live = {
    id: "r",
    action: "transfer",
    order_id: "order_1",
    receiver_id: SCENE.buyer_person_id,
    zenflows_event_id: "06GEVENT",
    zenflows_sync: { id: "ifzs_1", status: "done" },
  };
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "t" } },
    "POST /api/market/market/zenflows-sync/ifzs_1/retry": { body: { sync: { status: "done" } } },
    "GET /api/market/market/receipts": {
      body: { receipts: [{ ...live, id: "other", order_id: "order_2" }, live] },
    },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.retrySync("order_1", "ifzs_1");
  assert.equal(out.ok, true);
  assert.equal((out as { ok: true; data: { id: string } }).data.id, "r");
  const retry = calls.find(c => c.url.endsWith("/retry"))!;
  assert.deepEqual(retry.body, {});
  assert.equal(retry.headers["X-Interfacer-Auth"], undefined);
  assert.ok(!calls.some(c => c.url.includes("dev/store/sign")));
});

const LIVE = { label: "live", run: "r", live: true, context: SCENE.context, products: [] };
function liveWallet(personId = "06GSELLER0000000000000000A") {
  const signedOps: Array<{ op: string; params: unknown; person: string }> = [];
  return {
    signedOps,
    wallet: {
      personId,
      sign: async (o: any) => {
        signedOps.push(o);
        return "H:" + o.op;
      },
    },
  };
}
function liveRoutes(extra: Record<string, any> = {}) {
  return {
    "GET /api/market/market/store/config": { body: LIVE },
    "GET /api/market/market/store/session": { body: { challenge: "c" } },
    "POST /api/market/market/store/session": {
      body: {
        token: "t",
        customer_id: "cus",
        buyer_person_id: "06GSELLER0000000000000000A",
        email: "x@market.invalid",
      },
    },
    ...extra,
  };
}

test("live mode discloses no demo login: connecting without a wallet asks for login", async () => {
  const { fetchImpl, calls } = scriptedFetch({ "GET /api/market/market/store/config": { body: LIVE } });
  const out = await createMarketClient({ fetchImpl }).connect();
  assert.equal(out.ok, false);
  assert.equal((out as { ok: false; reason: string }).reason, "login_required");
  assert.ok(!calls.some(c => c.url.includes("emailpass")));
});

test("the wallet signs only the operation pinned to the clicked action, never a swapped one", async () => {
  const { wallet, signedOps } = liveWallet();
  const { fetchImpl, calls } = scriptedFetch(
    liveRoutes({
      "POST /api/market/market/store/prepare": {
        body: { op: "commerce.order.authorize", params: {}, person: wallet.personId },
      },
    })
  );
  const client = createMarketClient({ fetchImpl, wallet });
  await client.connect();
  const out = await client.markMilestone("stock", "order_1");
  assert.equal(out.ok, false);
  assert.equal(signedOps.filter(o => o.op !== "commerce.session.create").length, 0);
  assert.ok(!calls.some(c => c.url.includes("dev/store/sign")));
});

test("live seller milestone: wallet signs its own deliver; another person's op is refused with no dev signer", async () => {
  const { wallet, signedOps } = liveWallet();
  const ok = scriptedFetch(
    liveRoutes({
      "POST /api/market/market/store/prepare": {
        body: { op: "commerce.order.deliver", params: { order_id: "o" }, person: wallet.personId },
      },
      "POST /api/market/market/orders/o/deliver": { body: { receipt: { id: "r", action: "transfer" } } },
    })
  );
  const seller = createMarketClient({ fetchImpl: ok.fetchImpl, wallet });
  await seller.connect();
  assert.equal((await seller.markSold("stock", "o")).ok, true);
  assert.equal(
    ok.calls.find(c => c.url.endsWith("/deliver"))!.headers["X-Interfacer-Auth"],
    "H:commerce.order.deliver"
  );
  const other = scriptedFetch(
    liveRoutes({
      "POST /api/market/market/store/prepare": {
        body: { op: "commerce.order.deliver", params: { order_id: "o" }, person: "06GSOMEONEELSE00000000000A" },
      },
    })
  );
  const client = createMarketClient({ fetchImpl: other.fetchImpl, wallet });
  await client.connect();
  assert.equal((await client.markSold("stock", "o")).ok, false);
  assert.ok(!other.calls.some(c => c.url.includes("dev/store/sign")));
  assert.equal(signedOps.filter(o => o.op === "commerce.order.deliver").length, 1);
});

const STOCK_3 = { listing_id: "iflb_1", changed: true, stocked: 3, reserved: 0, available: 3, max_available: 5 };

test("listProduct owner-signs create, publish, checkout setup and the units on sale for the person's own resource", async () => {
  const { wallet, signedOps } = liveWallet();
  const { fetchImpl, calls } = scriptedFetch(
    liveRoutes({
      "POST /api/market/market/listings/live": { status: 201, body: { binding: { id: "iflb_1" } } },
      "POST /api/market/market/listings/iflb_1/publish": { body: {} },
      "POST /api/market/market/listings/iflb_1/checkout": { body: {} },
      "POST /api/market/market/listings/iflb_1/stock": { body: STOCK_3 },
    })
  );
  const client = createMarketClient({ fetchImpl, wallet });
  await client.connect();
  const out = await client.listProduct("06GRESOURCE00000000000000A", 24.5, 3);
  assert.deepEqual(out, { ok: true, data: { listing_id: "iflb_1", stock: STOCK_3 } });
  assert.deepEqual(
    signedOps.filter(o => o.op !== "commerce.session.create").map(o => [o.op, o.params]),
    [
      ["commerce.listing.live.create", { resource_id: "06GRESOURCE00000000000000A" }],
      ["commerce.listing.publish", { listing_id: "iflb_1", priceEUR: 24.5 }],
      ["commerce.listing.checkout.setup", { listing_id: "iflb_1" }],
      ["commerce.listing.stock", { listing_id: "iflb_1", available: 3 }],
    ]
  );
  assert.deepEqual(calls.find(c => c.url.endsWith("/publish"))!.body, { priceEUR: 24.5 });
  assert.deepEqual(calls.find(c => c.url.endsWith("/stock"))!.body, { available: 3 });
});

test("setStock: the seller signs how many units are on sale now; a refusal says why; no fractions", async () => {
  const { wallet, signedOps } = liveWallet();
  const { fetchImpl, calls } = scriptedFetch(
    liveRoutes({
      "POST /api/market/market/listings/iflb_1/stock": { body: { ...STOCK_3, available: 0, stocked: 2, reserved: 2 } },
      "POST /api/market/market/listings/iflb_2/stock": {
        status: 409,
        body: { reason: "stock_exceeds_onhand: at most 1 can be on sale" },
      },
    })
  );
  const client = createMarketClient({ fetchImpl, wallet });
  await client.connect();
  const withdrawn = await client.setStock("iflb_1", 0);
  assert.equal(withdrawn.ok && withdrawn.data.available, 0);
  assert.deepEqual(
    signedOps.filter(o => o.op === "commerce.listing.stock").map(o => o.params),
    [{ listing_id: "iflb_1", available: 0 }]
  );
  const refused = await client.setStock("iflb_2", 4);
  assert.deepEqual(refused, { ok: false, reason: "stock_exceeds_onhand: at most 1 can be on sale" });
  const before = calls.length;
  assert.deepEqual(await client.setStock("iflb_1", 1.5), { ok: false, reason: "invalid_quantity" });
  assert.equal(calls.length, before);
});

test("an upstream refusal surfaces as ok:false with the reason", async () => {
  const { fetchImpl } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "t" } },
    "POST /api/market/market/match": { status: 400, body: { reason: "demo_product_required" } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.match("design_1");
  assert.equal(out.ok, false);
  assert.equal((out as { ok: false; reason: string }).reason, "demo_product_required");
});

test("logged-in buyers authenticate with a signed challenge, not the disclosed fixture login", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "GET /api/market/market/store/session": { body: { challenge: "one-use" } },
    "POST /api/market/market/store/session": {
      body: {
        token: "real-token",
        customer_id: "cus_real",
        buyer_person_id: "real-person",
        email: "real@market.invalid",
      },
    },
    "POST /api/market/market/store/prepare": {
      body: { op: "commerce.order.dev.capture", params: { order_id: "order_1" }, person: "real-person" },
    },
    "POST /api/market/market/store/capture": { body: { captured: true } },
  });
  const signed: unknown[] = [];
  const client = createMarketClient({
    fetchImpl,
    wallet: {
      personId: "real-person",
      sign: async op => {
        signed.push(op);
        return "REAL_PROOF";
      },
    },
  });
  assert.equal((await client.connect()).ok, true);
  assert.equal(client.scene?.buyer_person_id, "real-person");
  assert.equal(client.scene?.customer_id, "cus_real");
  assert.ok(!calls.some(c => c.url.includes("emailpass")));
  assert.deepEqual(signed[0], {
    op: "commerce.session.create",
    params: { challenge: "one-use" },
    person: "real-person",
  });
  await client.signed(
    "/api/market/market/store/capture",
    { orderId: "order_1" },
    { action: "capture", orderId: "order_1" }
  );
  assert.equal(calls[calls.length - 1].headers["X-Interfacer-Auth"], "REAL_PROOF");
  assert.ok(!calls.some(c => c.url.endsWith("/sign")));
});

test("a failed real-buyer session never falls back to the demo account", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "GET /api/market/market/store/session": { body: { challenge: "one-use" } },
    "POST /api/market/market/store/session": { status: 403, body: { reason: "authorization_denied" } },
  });
  const client = createMarketClient({ fetchImpl, wallet: { personId: "real-person", sign: async () => "PROOF" } });
  assert.deepEqual(await client.connect(), { ok: false, reason: "authorization_denied" });
  assert.ok(!calls.some(c => c.url.includes("emailpass")));
  await assert.rejects(client.signed("/api/market/market/store/capture", {}, {}));
});

test("the low-level api throws a MarketError carrying the reason on a non-ok response", async () => {
  const { fetchImpl } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "t" } },
    "GET /api/market/market/designs": { status: 403, body: { reason: "local_storefront_only" } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  await assert.rejects(
    () => client.api("/api/market/market/designs"),
    (e: unknown) => e instanceof MarketError && (e as MarketError).reason === "local_storefront_only"
  );
});

test("browse loads the public scene without a session, so anyone can see the catalog", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: LIVE },
    "GET /api/market/store/products": { body: { products: [] } },
  });
  const client = createMarketClient({ fetchImpl });
  assert.equal((await client.browse()).ok, true);
  assert.equal((await client.catalog()).ok, true);
  assert.ok(!calls.some(c => c.url.includes("session") || c.url.includes("emailpass")));
  assert.equal(calls[1].headers["x-publishable-api-key"], "pk_test");
  assert.equal(calls[1].headers["Authorization"], undefined);
});

test("setBuildListing: the service owner signs exactly the listing params", async () => {
  const { wallet, signedOps } = liveWallet();
  const params = {
    service_id: "06GSERVCE0000000000000000A",
    design_id: "06GDESGN0000000000000000AA",
    base_price_eur: 10,
    per_unit_price_eur: 4.5,
    lead_days: 4,
    active: true,
  };
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: LIVE },
    "POST /api/market/market/catalog/build-listings": { status: 201, body: { created: true } },
  });
  const out = await createMarketClient({ fetchImpl, wallet }).setBuildListing(params);
  assert.equal(out.ok, true);
  assert.deepEqual(signedOps, [{ op: "catalog.build.list", params, person: wallet.personId }]);
  const post = calls.find(c => c.method === "POST")!;
  assert.deepEqual(post.body, params);
  assert.equal(post.headers["X-Interfacer-Auth"], "H:catalog.build.list");
});

test("a pilot's audience goes into every signature: owner, session and prepared operations", async () => {
  const { wallet, signedOps } = liveWallet();
  const PILOT = { ...LIVE, context: { ...LIVE.context, audience: "interfacer-commerce:dpp-dev" } };
  const { fetchImpl } = scriptedFetch({
    ...liveRoutes({ "GET /api/market/market/store/config": { body: PILOT } }),
    "POST /api/market/market/catalog/build-listings": { status: 201, body: { created: true } },
  });
  const client = createMarketClient({ fetchImpl, wallet });
  assert.equal((await client.connect()).ok, true);
  await client.setBuildListing({
    service_id: "s",
    design_id: "d",
    base_price_eur: 1,
    per_unit_price_eur: 1,
    lead_days: 1,
    active: true,
  });
  assert.deepEqual(
    signedOps.map(o => (o as any).audience),
    ["interfacer-commerce:dpp-dev", "interfacer-commerce:dpp-dev"]
  );
});

test("buildListings forwards only the filters given", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/catalog/build-listings": { body: { listings: [] } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.buildListings();
  await client.buildListings({ provider: "P1", includeInactive: true });
  assert.equal(calls[0].url, "/api/market/market/catalog/build-listings");
  assert.equal(calls[1].url, "/api/market/market/catalog/build-listings?provider=P1&include_inactive=1");
});

test("purchase ships to the address the buyer typed; myOrders needs a session", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok" } },
    "POST /api/market/store/carts": { body: { cart: { id: "cart_1" } } },
    "POST /api/market/store/carts/cart_1/customer": { body: { cart: { id: "cart_1" } } },
    "GET /api/market/store/carts/cart_1": { body: { cart: { completed_at: null, items: [] } } },
    "POST /api/market/store/carts/cart_1/line-items": { status: 500, body: { reason: "stop_here" } },
  });
  const client = createMarketClient({ fetchImpl });
  const signedOut = await client.myOrders();
  assert.equal(signedOut.ok, false);
  await client.connect();
  const address = {
    first_name: "Luca",
    last_name: "Bianchi",
    address_1: "Via Po 18",
    city: "Torino",
    postal_code: "10123",
    country_code: "it",
  };
  const out = await client.purchase("stock", "var_1", {}, address);
  assert.equal(out.ok, false);
  const created = calls.find(c => c.method === "POST" && c.url === "/api/market/store/carts");
  assert.deepEqual((created!.body as any).shipping_address, address);
});

test("a business buyer's company, VAT number and billing address go on the new cart", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok" } },
    "POST /api/market/store/carts": { body: { cart: { id: "cart_1" } } },
    "POST /api/market/store/carts/cart_1/customer": { body: { cart: { id: "cart_1" } } },
    "GET /api/market/store/carts/cart_1": { body: { cart: { completed_at: null, items: [] } } },
    "POST /api/market/store/carts/cart_1/line-items": { status: 500, body: { reason: "stop_here" } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const shipping = {
    first_name: "Ada",
    last_name: "Rossi",
    address_1: "Via Roma 1",
    city: "Roma",
    postal_code: "00100",
    country_code: "it",
  };
  const billing = { ...shipping, company: "Officina Rossi S.r.l.", metadata: { vat_number: "IT12345678901" } };
  await client.purchase("stock", "var_1", {}, { ...shipping, billing });
  const created = calls.find(c => c.method === "POST" && c.url === "/api/market/store/carts")!.body as any;
  assert.deepEqual(created.shipping_address, shipping);
  assert.deepEqual(created.billing_address, billing);
  // A private buyer's cart has no billing address.
  calls.length = 0;
  await client.purchase("stock", "var_1", {}, { ...shipping, billing: null });
  const priv = calls.find(c => c.method === "POST" && c.url === "/api/market/store/carts")!.body as any;
  assert.equal("billing_address" in priv, false);
});

test("a retry writes the corrected details on its open cart; a refused VAT number is the buyer's to fix", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok" } },
    "GET /api/market/store/carts/cart_1": { body: { cart: { completed_at: null, items: [] } } },
    "POST /api/market/store/carts/cart_1": { body: { cart: { id: "cart_1" } } },
    "POST /api/market/store/carts/cart_1/line-items": { status: 500, body: { reason: "stop_here" } },
    "POST /api/market/store/carts": { status: 400, body: { type: "invalid_data", reason: "vat_number_invalid" } },
  });
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const shipping = {
    first_name: "Ada",
    last_name: "Rossi",
    address_1: "Via Roma 1",
    city: "Roma",
    postal_code: "00100",
    country_code: "it",
  };
  const billing = { ...shipping, company: "Officina Rossi S.r.l.", metadata: { vat_number: "IT12345678901" } };
  await client.purchase("stock", "var_1", { cartId: "cart_1" }, { ...shipping, billing });
  assert.deepEqual(calls.find(c => c.method === "POST" && c.url === "/api/market/store/carts/cart_1")!.body, {
    shipping_address: shipping,
    billing_address: billing,
  });
  // Back to a private buyer: the earlier company and VAT number are cleared.
  calls.length = 0;
  await client.purchase("stock", "var_1", { cartId: "cart_1" }, { ...shipping, billing: null });
  assert.deepEqual(
    (calls.find(c => c.method === "POST" && c.url === "/api/market/store/carts/cart_1")!.body as any).billing_address,
    {
      company: "",
      metadata: { vat_number: "" },
    }
  );
  // A payment already opened on the cart: its details stay as they are.
  calls.length = 0;
  await client.purchase(
    "stock",
    "var_1",
    { cartId: "cart_1", clientSecret: "pi_x", stripeAccount: "acct" },
    { ...shipping, billing }
  );
  assert.equal(
    calls.some(c => c.method === "POST" && c.url === "/api/market/store/carts/cart_1"),
    false
  );
  // The marketplace's refusal reaches the page as its reason.
  const refused = await client.purchase("stock", "var_1", {}, { ...shipping, billing });
  assert.deepEqual(refused, { ok: false, reason: "vat_number_invalid" });
});

// --- real payments (Stripe Connect direct charges) ---

const STRIPE_SCENE = {
  ...SCENE,
  payments: {
    provider: "stripe",
    provider_id: "pp_stripe_stripe",
    publishable_key: "pk_test_x",
    terms: { terms_version: "2026-11", fee_bps: 800, fee_fixed_cents: 0 },
    return_window_days: 14,
    charges: "direct",
    capture: { stock: "delivery", build: "order" },
    authorization_days: 7,
  },
};

function stripeRoutes(extra: Record<string, { status?: number; body: unknown }> = {}) {
  return {
    "GET /api/market/market/store/config": { body: STRIPE_SCENE },
    "POST /api/market/auth/customer/emailpass": { body: { token: "tok" } },
    "POST /api/market/store/carts": { body: { cart: { id: "cart_1" } } },
    "POST /api/market/store/carts/cart_1/customer": { body: { cart: { id: "cart_1" } } },
    "GET /api/market/store/carts/cart_1": { body: { cart: { completed_at: null, items: [] } } },
    "POST /api/market/store/carts/cart_1/line-items": { body: { cart: { id: "cart_1" } } },
    "POST /api/market/market/store/payment": {
      body: {
        provider_id: "pp_stripe_stripe",
        client_secret: "pi_1_secret_a",
        stripe_account: "acct_seller",
        amount_cents: 1995,
      },
    },
    "POST /api/market/dev/store/sign": { body: { header: "SIG" } },
    "POST /api/market/store/carts/cart_1/complete": { body: { type: "order", order: { id: "order_1" } } },
    "POST /api/market/market/store/capture": { body: { captured: false, capture_at: "delivery" } },
    ...extra,
  };
}

const paths = (calls: Array<{ method: string; url: string }>) => calls.map(c => `${c.method} ${c.url.split("?")[0]}`);

test("a product's cart holds one line of the units being bought, set again if the buyer changed them", async () => {
  const { fetchImpl, calls } = scriptedFetch(
    stripeRoutes({
      "GET /api/market/store/carts/cart_1": {
        body: { cart: { completed_at: null, items: [{ id: "li_1", variant_id: "var_1", quantity: 2 }] } },
      },
      "POST /api/market/store/carts/cart_1/line-items/li_1": { body: { cart: { id: "cart_1" } } },
    })
  );
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  assert.equal((await client.preparePayment("stock", "var_1", { cartId: "cart_1", quantity: 3 })).ok, true);
  assert.deepEqual(calls.find(c => c.url.endsWith("/line-items/li_1"))!.body, { quantity: 3 });
  assert.equal(calls.filter(c => c.url.endsWith("/line-items")).length, 0);
  // Same quantity: the line is left alone.
  calls.length = 0;
  assert.equal((await client.preparePayment("stock", "var_1", { cartId: "cart_1", quantity: 2 })).ok, true);
  assert.equal(calls.filter(c => c.url.includes("line-items")).length, 0);
});

test("a new product cart adds the units chosen; zero or a fraction is refused before any cart write", async () => {
  const { fetchImpl, calls } = scriptedFetch(stripeRoutes());
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  assert.equal((await client.preparePayment("stock", "var_1", { quantity: 2 })).ok, true);
  assert.deepEqual(calls.find(c => c.url.endsWith("/line-items"))!.body, { variant_id: "var_1", quantity: 2 });
  calls.length = 0;
  const bad = await client.preparePayment("stock", "var_1", { cartId: "cart_1", quantity: 0 });
  assert.deepEqual(bad, { ok: false, reason: "invalid_quantity" });
  assert.equal(calls.filter(c => c.url.includes("line-items") || c.url.includes("payment")).length, 0);
});

test("stripe: preparing opens the payment on the seller's account through the marketplace route only", async () => {
  const { fetchImpl, calls } = scriptedFetch(stripeRoutes());
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.preparePayment("stock", "var_1", {});
  assert.deepEqual(out.ok && [out.data.clientSecret, out.data.stripeAccount, out.data.amountCents], [
    "pi_1_secret_a",
    "acct_seller",
    1995,
  ]);
  const called = paths(calls);
  assert.ok(
    called.indexOf("POST /api/market/store/carts/cart_1/line-items") <
      called.indexOf("POST /api/market/market/store/payment")
  );
  assert.deepEqual(calls.find(c => c.url.endsWith("/market/store/payment"))!.body, { cartId: "cart_1" });
  // Never a client-made Stripe session (account and fee are the server's).
  assert.equal(calls.filter(c => c.url.includes("payment-sessions")).length, 0);
});

test("stripe: paying confirms on the seller's account, places the order; a product is charged at delivery", async () => {
  const { fetchImpl, calls } = scriptedFetch(stripeRoutes());
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const confirmed: string[][] = [];
  const saved: any[] = [];
  const state: any = { cartId: "cart_1", clientSecret: "pi_1_secret_a", stripeAccount: "acct_seller" };
  const out = await client.purchase("stock", "var_1", state, undefined, {
    confirm: async (secret, account) => {
      confirmed.push([secret, account]);
    },
    save: st => saved.push({ ...st }),
  });
  assert.equal(out.ok, true);
  assert.deepEqual(confirmed, [["pi_1_secret_a", "acct_seller"]]);
  const called = paths(calls);
  assert.ok(
    called.indexOf("POST /api/market/store/carts/cart_1/complete") <
      called.indexOf("POST /api/market/market/store/capture")
  );
  assert.equal(calls.filter(c => c.url.includes("line-items") || c.url.includes("payment")).length, 0);
  assert.equal(out.ok && out.data.authorized, true);
  assert.equal(out.ok && out.data.paid, true);
  assert.equal(out.ok && out.data.captured, false); // charged when the seller delivers
  assert.equal(saved.at(-1).authorized, true);
});

test("stripe: a refused payment is forgotten, so the next attempt opens a fresh one; no order is placed", async () => {
  const { fetchImpl, calls } = scriptedFetch(stripeRoutes());
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const state: any = { cartId: "cart_1", clientSecret: "pi_1_secret_a", stripeAccount: "acct_seller" };
  const out = await client.purchase("stock", "var_1", state, undefined, {
    confirm: async () => {
      throw new MarketError("card_declined", 402);
    },
    save: () => undefined,
  });
  assert.deepEqual(out, { ok: false, reason: "card_declined" });
  assert.equal(state.clientSecret, undefined);
  assert.equal(state.stripeAccount, undefined);
  assert.equal(calls.filter(c => c.url.includes("/complete")).length, 0);
});

test("stripe: a seller who cannot be paid stops the checkout before any payment form", async () => {
  const { fetchImpl } = scriptedFetch(
    stripeRoutes({
      "POST /api/market/market/store/payment": { status: 400, body: { message: "seller_payouts_not_ready" } },
    })
  );
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  assert.deepEqual(await client.preparePayment("stock", "var_1", {}), {
    ok: false,
    reason: "seller_payouts_not_ready",
  });
});

test("stripe: without the page's Payment Element, or before preparing, the client refuses rather than paying", async () => {
  const { fetchImpl } = scriptedFetch(stripeRoutes());
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  assert.deepEqual(await client.purchase("stock", "var_1", { cartId: "cart_1" }), {
    ok: false,
    reason: "payment_confirmation_required",
  });
  const pay = { confirm: async () => undefined, save: () => undefined };
  assert.deepEqual(await client.purchase("stock", "var_1", { cartId: "cart_1" }, undefined, pay), {
    ok: false,
    reason: "payment_session_required",
  });
});

test("after-sale: the buyer signs a case with exactly its params; the seller signs a partial refund", async () => {
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: STRIPE_SCENE },
    "POST /api/market/market/orders/order_1/cases": { status: 201, body: { case: { id: "ifcase_1" } } },
    "POST /api/market/market/orders/order_1/cases/ifcase_1/returned": { body: { case: { id: "ifcase_1" } } },
    "POST /api/market/market/orders/order_1/refunds": { status: 201, body: { refund: { id: "ifrf_1" } } },
  });
  const signedOps: any[] = [];
  const wallet = {
    personId: "person_buyer",
    sign: async (op: any) => {
      signedOps.push(op);
      return "SIGNED";
    },
  } as any;
  const client = createMarketClient({ fetchImpl, wallet });
  assert.equal((await client.openCase("order_1", "return", "Too small")).ok, true);
  assert.equal((await client.confirmReturn("order_1", "ifcase_1", 1500, "Scratched")).ok, true);
  assert.equal((await client.refund("order_1", 500, "Late")).ok, true);
  assert.deepEqual(
    signedOps.map(o => [o.op, o.params]),
    [
      ["commerce.order.case.open", { order_id: "order_1", kind: "return", reason: "Too small" }],
      [
        "commerce.order.case.returned",
        { order_id: "order_1", case_id: "ifcase_1", refund_cents: 1500, note: "Scratched" },
      ],
      ["commerce.order.refund", { order_id: "order_1", amount_cents: 500, reason: "Late" }],
    ]
  );
  // The request body IS the signed params.
  const posted = calls.filter(c => c.method === "POST").map(c => c.body);
  assert.deepEqual(
    posted,
    signedOps.map(o => o.params)
  );
  assert.ok(calls.filter(c => c.method === "POST").every(c => c.headers["X-Interfacer-Auth"] === "SIGNED"));
});

test("live connect: two connects at once share one login", async () => {
  const { wallet } = liveWallet();
  const { fetchImpl, calls } = scriptedFetch(liveRoutes());
  const client = createMarketClient({ fetchImpl, wallet });
  const [a, b] = await Promise.all([client.connect(), client.connect()]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(calls.filter(c => c.method === "POST" && c.url.endsWith("/market/store/session")).length, 1);
});

test("live connect: a login refused while the signature check timed out is tried once more", async () => {
  const { wallet } = liveWallet();
  const routes = liveRoutes();
  const base = scriptedFetch(routes);
  let logins = 0;
  const fetchImpl = (async (url: string, init: any = {}) => {
    if ((init.method ?? "GET") === "POST" && url.split("?")[0].endsWith("/market/store/session") && logins++ === 0)
      return {
        status: 400,
        ok: false,
        headers: { get: () => null },
        json: async () => ({ message: "authorization_denied" }),
      } as any;
    return base.fetchImpl(url, init);
  }) as unknown as typeof fetch;
  const res = await createMarketClient({ fetchImpl, wallet }).connect();
  assert.equal(res.ok, true);
  assert.equal(logins, 2);
});

test("VAT (#1008): the payment's treatment reaches the checkout; reverse charge pays the net amount", async () => {
  const vat = { kind: "reverse_charge", charged_cents: 1635, net_cents: 1635, vat_cents: 360, rate_bps: 2200 };
  const { fetchImpl } = scriptedFetch(
    stripeRoutes({
      "POST /api/market/market/store/payment": {
        body: {
          provider_id: "pp_stripe_stripe",
          client_secret: "pi_1_secret_a",
          stripe_account: "acct_seller",
          amount_cents: 1635,
          vat,
        },
      },
    })
  );
  const client = createMarketClient({ fetchImpl });
  await client.connect();
  const out = await client.preparePayment("stock", "var_1", {});
  assert.deepEqual(out.ok && [out.data.amountCents, out.data.vat], [1635, vat]);
  // The page keeps the journey in localStorage and may be reloaded by a bank
  // redirect: the seller is still told the amount that was charged.
  const paid = await client.purchase("stock", "var_1", JSON.parse(JSON.stringify(out.ok && out.data)), undefined, {
    confirm: async () => undefined,
    save: () => undefined,
  });
  assert.equal(paid.ok && paid.data.amountCents, 1635);
});

test("VAT (#1008): a seller reads their tax profile and signs a new one with exactly its params", async () => {
  const view = { profile: { vat_registered: true, vat_number: "IT12345678902", vat_rate_bps: 2200 } };
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: STRIPE_SCENE },
    "GET /api/market/market/store/seller/tax-profile": { body: { profile: null } },
    "POST /api/market/market/store/seller/tax-profile": { body: view },
  });
  const signedOps: any[] = [];
  const wallet = {
    personId: "person_seller",
    sign: async (op: any) => {
      signedOps.push(op);
      return "SIGNED";
    },
  } as any;
  const client = createMarketClient({ fetchImpl, wallet });
  const profile = { vat_registered: true, vat_number: "IT12345678902", vat_rate_bps: 2200 };
  const saved = await client.saveTaxProfile(profile);
  assert.deepEqual(saved.ok && saved.data, view);
  assert.deepEqual(
    signedOps.map(o => [o.op, o.params]),
    [["commerce.seller.tax_profile", profile]]
  );
  const post = calls.find(c => c.method === "POST")!;
  assert.deepEqual(post.body, profile);
  assert.equal(post.headers["X-Interfacer-Auth"], "SIGNED");
});

test("seller approval: a request and an administrator's answer sign exactly their params", async () => {
  const pending = {
    required: true,
    status: "pending",
    note: "Lamps",
    updated_at: null,
    is_admin: false,
    admins: ["A"],
  };
  const row = { person_id: "P", person_name: "Ada", status: "approved", revision: 2, note: null };
  const { fetchImpl, calls } = scriptedFetch({
    "GET /api/market/market/store/config": { body: STRIPE_SCENE },
    "POST /api/market/market/store/seller/approval": { body: { created: true, ...pending } },
    "POST /api/market/market/store/seller-approvals": { body: { approval: row } },
    "GET /api/market/market/store/seller-approvals": { status: 400, body: { message: "seller_admin_required" } },
  });
  const signedOps: any[] = [];
  const wallet = {
    personId: "me",
    sign: async (op: any) => {
      signedOps.push(op);
      return "SIGNED";
    },
  } as any;
  const client = createMarketClient({ fetchImpl, wallet });
  const asked = await client.requestSellerApproval("Lamps");
  assert.ok(asked.ok && asked.data.created && asked.data.status === "pending");
  const decision = { person_id: "P", revision: 1, decision: "approve" as const, reason: "" };
  const answered = await client.decideSellerApproval(decision);
  assert.deepEqual(answered, { ok: true, data: row });
  assert.deepEqual(
    signedOps.map(o => [o.op, o.params, o.person]),
    [
      ["commerce.seller.approval.request", { message: "Lamps" }, "me"],
      ["commerce.seller.approval.decide", decision, "me"],
    ]
  );
  assert.deepEqual(
    calls.filter(c => c.method === "POST").map(c => c.body),
    [{ message: "Lamps" }, decision]
  );
  assert.deepEqual(await client.sellerApprovals(), { ok: false, reason: "seller_admin_required" });
});
