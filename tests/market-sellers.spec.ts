// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
// LIVE marketplace with real actors only (Medusa started with INTERFACER_ZENFLOWS_URL).
// Creates disposable registered People and their own Zenflows resources:
// - on Start selling a designer publishes a Design's requirements, a maker
//   registers a Service and lists that design at their own price, a seller puts
//   a Product on sale;
// - a buyer buys the unit from the product page and orders the build from the
//   design page, through checkout;
// - each seller signs their own milestone on Selling; the buyer's order page
//   shows the Interfacer record.
// Zenflows is then queried for who did what. No fixture key is involved.
// With Zenflows GQL_AUTH_CALLS/AUTHZ_ENFORCE on, setup calls are signed like the SDK
// (zenflows-user + zenflows-sign over the body without spaces); createPerson uses
// MARKET_TEST_ZENFLOWS_ADMIN, and every economic write is signed by its own provider.
// MARKET_LIVE_E2E=1 TEST_BASE_URL=http://localhost:3002 playwright test tests/market-sellers.spec.ts
import { expect, test, type Browser, type Page } from "@playwright/test";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";

const enabled = process.env.MARKET_LIVE_E2E === "1";
const zenflows = process.env.MARKET_TEST_ZENFLOWS_URL || "http://localhost:8000/api";

function base58(bytes: Uint8Array): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const digits: number[] = [];
  for (const byte of Array.from(bytes)) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] * 256;
      digits[i] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let leading = "";
  for (const byte of Array.from(bytes)) {
    if (byte !== 0) break;
    leading += "1";
  }
  return (
    leading +
    digits
      .reverse()
      .map(d => alphabet[d])
      .join("")
  );
}

type Person = { id: string; seed: string; publicKey: string; email: string; user: string; key: KeyObject };
let observer: Person | null = null; // signs verification reads once people exist

async function gql(request: any, query: string, variables: unknown = {}, opts: { as?: Person; admin?: boolean } = {}) {
  const body = JSON.stringify({ query: query.replace(/\s+/g, " ").trim(), variables });
  const as = opts.as ?? observer;
  const headers: Record<string, string> = { "content-type": "application/json" };
  // Zenflows ignores zenflows-user/-sign when zenflows-admin is present: never both.
  if (opts.admin) headers["zenflows-admin"] = process.env.MARKET_TEST_ZENFLOWS_ADMIN || "";
  else if (as)
    Object.assign(headers, {
      "zenflows-user": as.user,
      "zenflows-sign": sign(null, Buffer.from(body.replace(/ /g, ""), "utf8"), as.key).toString("base64"),
    });
  const res = await request.post(zenflows, { data: body, headers });
  expect(res.ok()).toBeTruthy();
  const json = await res.json();
  expect(json.errors).toBeUndefined();
  return json.data;
}

async function newPerson(request: any, role: string): Promise<Person> {
  const { privateKey } = generateKeyPairSync("ed25519");
  const key = privateKey.export({ format: "jwk" }) as { d: string; x: string };
  const user = `market${role}${Date.now()}`;
  const publicKey = base58(Uint8Array.from(Buffer.from(key.x, "base64url")));
  const data = await gql(
    request,
    `mutation($p: PersonCreateParams!) { createPerson(person: $p) { agent { id } } }`,
    { p: { name: `Marketplace ${role}`, user, email: `${user}@market.invalid`, eddsaPublicKey: publicKey } },
    { admin: true }
  );
  return {
    id: data.createPerson.agent.id,
    seed: base58(Uint8Array.from(Buffer.from(key.d, "base64url"))),
    publicKey,
    email: `${user}@market.invalid`,
    user,
    key: privateKey,
  };
}

async function ownResource(
  request: any,
  owner: Person,
  spec: "Design" | "Service" | "Product",
  name: string,
  quantity = 1
) {
  const v = (
    await gql(
      request,
      `{ instanceVariables { specs { specProjectDesign { id } specProjectService { id }
    specProjectProduct { id } } units { unitOne { id } } } }`,
      {},
      { as: owner }
    )
  ).instanceVariables;
  const conformsTo = {
    Design: v.specs.specProjectDesign.id,
    Service: v.specs.specProjectService.id,
    Product: v.specs.specProjectProduct.id,
  }[spec];
  const data = await gql(
    request,
    `mutation($e: EconomicEventCreateParams!, $r: EconomicResourceCreateParams!) {
    createEconomicEvent(event: $e, newInventoriedResource: $r) { economicEvent { resourceInventoriedAs { id } } } }`,
    {
      e: {
        action: "raise",
        provider: owner.id,
        receiver: owner.id,
        resourceConformsTo: conformsTo,
        resourceQuantity: { hasNumericalValue: quantity, hasUnit: v.units.unitOne.id },
        hasPointInTime: new Date().toISOString(),
      },
      r: { name },
    },
    { as: owner }
  );
  return data.createEconomicEvent.economicEvent.resourceInventoriedAs.id as string;
}

// The Interfacer inbox does not run locally: each browser context talks to this
// in-memory stand-in (same request/response shapes as the SDK's inbox calls), so
// the test sees exactly which notices the GUI sends and how /notification shows them.
type InboxMessage = { id: number; sender: string; receivers: string[]; content: any; read: boolean };
const inbox: InboxMessage[] = [];
const mailbox = (receiver: string) => inbox.filter(m => m.receivers.includes(receiver));

async function as(browser: Browser, person: Person): Promise<Page> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  await context.route(/\/inbox\/(send|read|count-unread|set-read)$/, async route => {
    const op = route.request().url().split("/").pop();
    const body = route.request().postDataJSON() ?? {};
    const json = (data: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    if (op === "send") {
      inbox.push({
        id: inbox.length + 1,
        sender: body.sender,
        receivers: body.receivers,
        content: body.content,
        read: false,
      });
      return json({ success: true });
    }
    if (op === "read") return json({ success: true, request_id: body.request_id, messages: mailbox(person.id) });
    if (op === "count-unread") return json({ success: true, count: mailbox(person.id).filter(m => !m.read).length });
    const m = inbox.find(x => x.id === body.message_id);
    if (m) m.read = true;
    return json({ success: true });
  });
  const page = await context.newPage();
  await page.addInitScript(
    (p: { seed: string; publicKey: string; email: string; user: string }) => {
      localStorage.setItem("eddsaPrivateKey", p.seed);
      localStorage.setItem("eddsaPublicKey", p.publicKey);
      localStorage.setItem("authEmail", p.email);
      localStorage.setItem("authUsername", p.user);
    },
    { seed: person.seed, publicKey: person.publicKey, email: person.email, user: person.user }
  );
  return page;
}

type Track = "design" | "service" | "product";

// Start selling, focused on one of the person's own resources: fill what the
// form needs (no prefilled sizes or places) and sign it.
async function offer(page: Page, track: Track, resource: string, fields: Record<string, string>, expected: string) {
  await page.goto(`/market/start-selling?${track}=${resource}`);
  const card = page.locator(`[data-resource="${resource}"]`);
  await expect(card).toBeVisible({ timeout: 30000 });
  for (const [field, value] of Object.entries(fields))
    await card.getByTestId(`market-offer-field-${field}`).fill(value);
  await card.getByTestId("market-offer-submit").click();
  await expect(card.getByTestId("market-offer-message")).toHaveText(expected, { timeout: 30000 });
}

// The maker ticks a registered design their machines fit, at their own price.
async function listBuild(page: Page, service: string, design: string) {
  await page.goto(`/market/start-selling?service=${service}`);
  const row = page.locator(`[data-testid="market-build-listing"][data-design="${design}"]`);
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.getByTestId("market-build-field-base").fill("8");
  await row.getByTestId("market-build-field-unit").fill("3.5");
  await row.getByTestId("market-build-field-days").fill("4");
  await row.getByTestId("market-build-list-btn").click();
  await expect(row.getByTestId("market-build-message")).toHaveText("Listed. Buyers see you on this design.", {
    timeout: 30000,
  });
}

async function checkout(page: Page) {
  const form = page.getByTestId("market-checkout");
  await expect(form).toBeVisible({ timeout: 30000 });
  await form.getByLabel("Street and number").fill("Via Po 18");
  await form.getByLabel("Postal code").fill("10123");
  await form.getByLabel("City").fill("Torino");
  await form.getByTestId("market-place-order").click();
  await page.waitForURL(/\/market\/orders\/[^/?]+\?placed=1/, { timeout: 90000 });
  await expect(page.getByTestId("market-order-placed")).toBeVisible({ timeout: 30000 });
  return new URL(page.url()).pathname.split("/").pop()!;
}

async function signMilestone(page: Page, kind: "stock" | "build", order: string) {
  await page.goto("/market/selling");
  const sale = page.locator(`[data-testid="market-sale"][data-order="${order}"]`);
  await expect(sale).toBeVisible({ timeout: 30000 });
  await expect(sale).toHaveAttribute("data-kind", kind);
  await sale.getByTestId(`market-sale-milestone-${kind}`).click();
  await expect(sale.getByTestId("market-zenflows-event")).toContainText("Recorded on Interfacer", { timeout: 60000 });
}

test.describe("live marketplace with real sellers", () => {
  test.skip(!enabled, "set MARKET_LIVE_E2E=1 with GUI, live Medusa and local Zenflows running");
  test.setTimeout(300000);
  test("owners bring their resources; a maker lists a design; the buyer buys and orders a build; each seller signs", async ({
    browser,
    request,
  }) => {
    const config = await (await request.get("/api/market/market/store/config")).json();
    test.skip(!config.live, "Medusa is in standalone fixture mode");
    expect(config.password).toBeUndefined();
    const stamp = Date.now();
    const [designer, maker, seller, buyer, outsider] = await Promise.all(
      ["designer", "maker", "seller", "buyer", "outsider"].map(r => newPerson(request, r))
    );
    observer = buyer;
    const design = await ownResource(request, designer, "Design", `Live lamp shade ${stamp}`);
    const service = await ownResource(request, maker, "Service", `Live Torino FDM ${stamp}`);
    // Three lamps: the seller puts all three on sale, the buyer takes two.
    const product = await ownResource(request, seller, "Product", `Live recycled lamp ${stamp}`, 3);

    const designerPage = await as(browser, designer);
    await offer(designerPage, "design", design, { x: "120", y: "80", z: "60", quantity: "2" }, "Registered.");
    const makerPage = await as(browser, maker);
    await offer(makerPage, "service", service, { x: "220", y: "220", z: "250", city: "Torino" }, "Registered.");
    await listBuild(makerPage, service, design);
    const sellerPage = await as(browser, seller);
    await offer(sellerPage, "product", product, { price: "24.50", units: "3" }, "3 on sale.");
    // The seller does not see the designer's resource (accountable-only listing).
    await sellerPage.getByTestId("market-track-design").click();
    await expect(sellerPage.locator(`[data-resource="${design}"]`)).toHaveCount(0);

    // Anyone can browse: the catalog, narrowed to what is on sale, shows the
    // unit with its price and the design with its one maker.
    const buyerPage = await as(browser, buyer);
    await buyerPage.goto("/products?sale=on");
    await expect(buyerPage.locator(`[data-testid="catalog-offer"][data-resource="${product}"]`)).toBeVisible({
      timeout: 30000,
    });
    await buyerPage.goto("/designs?sale=on");
    const designOffer = buyerPage.locator(`[data-testid="catalog-offer"][data-resource="${design}"]`);
    await expect(designOffer.getByTestId("catalog-offer-status")).toHaveText("1 maker", { timeout: 30000 });

    // Ready-made: the product page's Buy block → checkout, signed by the buyer.
    const login = buyerPage.waitForResponse(
      res => res.url().endsWith("/market/store/session") && res.request().method() === "POST"
    );
    await buyerPage.goto(`/project/${product}`);
    const buy = buyerPage.getByTestId("market-buy-panel").filter({ visible: true });
    await expect(buy).toContainText("3 units available", { timeout: 30000 });
    await buy.getByTestId("market-buy-units-more").click();
    await expect(buy.getByTestId("market-buy-stock")).toHaveText("Buy 2 · €49.00");
    await buy.getByTestId("market-buy-stock").click();
    await expect(buyerPage.getByTestId("market-checkout-line")).toHaveText("2 × €24.50", { timeout: 30000 });
    const stockOrder = await checkout(buyerPage);
    const sessionResponse = await login;
    const session = await sessionResponse.json();
    expect(session.buyer_person_id).toBe(buyer.id);
    const replay = await buyerPage.request.post("/api/market/market/store/session", {
      headers: { "x-interfacer-auth": sessionResponse.request().headers()["x-interfacer-auth"] },
      data: {},
    });
    expect((await replay.json()).message).toBe("buyer_challenge_invalid");
    const devSigner = await request.post("/api/market/dev/store/sign", {
      headers: { authorization: `Bearer ${session.token}` },
      data: { action: "capture", orderId: "x" },
    });
    // Locally Medusa refuses its dev signer in live mode; a pilot proxy never forwards it.
    const pilot = Boolean(config.context.audience);
    expect(devSigner.status()).toBe(pilot ? 400 : 403);
    expect((await devSigner.json()).reason).toBe(pilot ? "market_path_forbidden" : "dev_signer_disabled_live");
    await expect(buyerPage.getByTestId("market-order-status")).toHaveText("Awaiting delivery");

    // Built on demand: the design page lists the maker at the LISTED price.
    await buyerPage.goto(`/project/${design}`);
    const panel = buyerPage.getByTestId("market-get-it-built").filter({ visible: true });
    const makerOption = panel.locator(`[data-testid="market-match-service"][data-service="${service}"]`);
    await expect(makerOption).toContainText("€15.00", { timeout: 30000 }); // 8 + 3.5 × 2
    await expect(makerOption).toContainText("ready in 4 days");
    await makerOption.click();
    await panel.getByTestId("market-order-build").click();
    const buildOrder = await checkout(buyerPage);
    await expect(buyerPage.getByTestId("market-order-status")).toHaveText("In production");

    // Another person sees none of these sales and cannot prepare their milestone.
    const outsiderPage = await as(browser, outsider);
    await outsiderPage.goto("/market/selling");
    await expect(outsiderPage.getByTestId("market-sales")).toBeVisible({ timeout: 30000 });
    await expect(outsiderPage.getByTestId("market-sale")).toHaveCount(0);

    // The buyer's checkout told each seller about their new order, once.
    const toSeller = mailbox(seller.id).filter(m => m.content.subject === "marketNewOrder");
    expect(toSeller).toHaveLength(1);
    expect(toSeller[0].sender).toBe(buyer.id);
    expect(toSeller[0].content.message).toMatchObject({ kind: "stock", orderId: stockOrder, totalEur: 49 });
    const toMaker = mailbox(maker.id).filter(m => m.content.subject === "marketNewOrder");
    expect(toMaker).toHaveLength(1);
    expect(toMaker[0].content.message).toMatchObject({ kind: "build", orderId: buildOrder, itemId: design });
    expect(mailbox(designer.id)).toHaveLength(0);

    // The seller finds it in Notifications and goes straight to Selling.
    await sellerPage.goto("/notification");
    const notice = sellerPage.getByTestId("market-notice-marketNewOrder");
    await expect(notice).toContainText(`Live recycled lamp ${stamp}`, { timeout: 30000 });
    await notice.getByRole("link", { name: "Fulfil in Selling" }).click();
    await sellerPage.waitForURL(/\/market\/selling$/);

    await signMilestone(sellerPage, "stock", stockOrder);
    await expect(sellerPage.getByTestId("market-stat-earned")).toHaveText("€49.00");
    // Two handed over, one still on sale; the seller withdraws it, then puts it back.
    await sellerPage.reload(); // on-hand as Interfacer has it after the handover
    const stock = sellerPage.locator(`[data-testid="market-products"] [data-testid="market-stock"]`).first();
    await expect(stock.getByTestId("market-stock-available")).toHaveText("1", { timeout: 30000 });
    await expect(stock.getByTestId("market-stock-sold")).toHaveText("2");
    await stock.getByTestId("market-stock-withdraw").click();
    await expect(stock.getByTestId("market-stock-message")).toHaveText("Withdrawn from sale.", { timeout: 30000 });
    await expect(stock.getByTestId("market-stock-available")).toHaveText("0");
    // Interfacer holds just one more lamp: two is refused before signing.
    await stock.getByTestId("market-stock-units").fill("2");
    await expect(stock.getByTestId("market-stock-save")).toBeDisabled();
    await stock.getByTestId("market-stock-units").fill("1");
    await stock.getByTestId("market-stock-save").click();
    await expect(stock.getByTestId("market-stock-message")).toHaveText("1 on sale.", { timeout: 30000 });
    await signMilestone(makerPage, "build", buildOrder);
    await expect(makerPage.getByTestId("market-stat-earned")).toHaveText("€15.00");
    await expect(makerPage.getByTestId("market-stat-designs")).toHaveText("1");
    const forbidden = await request.post("/api/market/market/store/prepare", {
      headers: { authorization: `Bearer ${session.token}` },
      data: { action: "deliver", orderId: stockOrder },
    });
    expect((await forbidden.json()).message).toBe("seller_order_required");

    // Each milestone told the buyer, signed by the seller who recorded it.
    const toBuyer = mailbox(buyer.id).filter(m => m.content.subject === "marketOrderFulfilled");
    expect(toBuyer.map(m => [m.sender, m.content.message.orderId]).sort()).toEqual(
      [
        [seller.id, stockOrder],
        [maker.id, buildOrder],
      ].sort()
    );
    await buyerPage.goto("/notification");
    await expect(buyerPage.getByTestId("market-notice-marketOrderFulfilled")).toHaveCount(2, { timeout: 30000 });

    // The buyer's order page shows the handover with its Interfacer ids.
    await buyerPage.goto(`/market/orders/${buildOrder}`);
    await expect(buyerPage.getByTestId("market-order-status")).toHaveText("Built and handed over", { timeout: 30000 });
    await expect(buyerPage.getByTestId("market-zenflows-id").first()).toBeVisible();

    // Receipts are per person: the buyer sees both of their orders.
    const receipts = (
      await (
        await request.get("/api/market/market/receipts", { headers: { authorization: `Bearer ${session.token}` } })
      ).json()
    ).receipts;
    const stockReceipt = receipts.find((r: any) => r.order_id === stockOrder);
    const buildReceipt = receipts.find((r: any) => r.order_id === buildOrder);
    const transfer = (
      await gql(
        request,
        `query($id: ID!) { economicEvent(id: $id) { action { id } provider { id }
      receiver { id } resourceInventoriedAs { id } toResourceInventoriedAs { primaryAccountable { id } } } }`,
        { id: stockReceipt.zenflows_event_id }
      )
    ).economicEvent;
    expect(transfer).toMatchObject({
      action: { id: "transfer" },
      provider: { id: seller.id },
      receiver: { id: buyer.id },
      resourceInventoriedAs: { id: product },
      toResourceInventoriedAs: { primaryAccountable: { id: buyer.id } },
    });
    const lamps = (
      await gql(request, `query($id: ID!) { economicResource(id: $id) { onhandQuantity { hasNumericalValue } } }`, {
        id: product,
      })
    ).economicResource;
    expect(Number(lamps.onhandQuantity.hasNumericalValue)).toBe(1);
    const moved = (
      await gql(request, `query($id: ID!) { economicEvent(id: $id) { resourceQuantity { hasNumericalValue } } }`, {
        id: stockReceipt.zenflows_event_id,
      })
    ).economicEvent;
    expect(Number(moved.resourceQuantity.hasNumericalValue)).toBe(2);
    const produced = (
      await gql(
        request,
        `query($id: ID!) { economicResource(id: $id) { previous {
      action { id } provider { id } outputOf { id finished } } } }`,
        { id: buildReceipt.zenflows_sync.resource_id }
      )
    ).economicResource;
    const produce = produced.previous.find((e: any) => e.action.id === "produce");
    expect(produce.provider.id).toBe(maker.id);
    expect(produce.outputOf).toMatchObject({ id: buildReceipt.zenflows_sync.process_id, finished: true });
    const handover = (
      await gql(request, `query($id: ID!) { economicEvent(id: $id) { provider { id } receiver { id } } }`, {
        id: buildReceipt.zenflows_event_id,
      })
    ).economicEvent;
    expect(handover).toMatchObject({ provider: { id: maker.id }, receiver: { id: buyer.id } });

    console.log(
      JSON.stringify({
        seller: seller.id,
        maker: maker.id,
        buyer: buyer.id,
        stockOrder,
        buildOrder,
        stockHandover: stockReceipt.zenflows_event_id,
        buildHandover: buildReceipt.zenflows_event_id,
        process: buildReceipt.zenflows_sync.process_id,
      })
    );
    for (const [page, path, name] of [
      [sellerPage, "/market/selling", "selling"],
      [buyerPage, "/products?sale=on", "catalogue"],
      [buyerPage, `/market/orders/${buildOrder}`, "order"],
    ] as const) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: `test-results/market-live-${name}-mobile.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });
});
