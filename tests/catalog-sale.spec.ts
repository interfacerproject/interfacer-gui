// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The catalog's marketplace facet (All / On sale / Not on sale) against live
// data, together with every other catalog filter. Each filter is clicked in the
// UI; the page's total is then checked against the same filter asked straight
// to Zenflows, and All must always be On sale + Not on sale.
//
// Needs a GUI with NEXT_PUBLIC_FF_MARKETPLACE=true whose /api/market reaches a
// Medusa, and that GUI's Zenflows GraphQL URL and LOSH id:
//
//   CATALOG_E2E=1 TEST_BASE_URL=http://localhost:3400 \
//   CATALOG_ZENFLOWS_URL=http://localhost:8000/api CATALOG_LOSH_ID=<NEXT_PUBLIC_LOSH_ID> \
//     pnpm exec playwright test tests/catalog-sale.spec.ts --project=chromium
//
// "Not on sale" needs a Zenflows with the notId filter; against one without
// it those checks are skipped (and say so).

import { APIRequestContext, Page, expect, test } from "@playwright/test";
import { createMarketClient } from "../lib/market/client";
import { designOffers, productOffers } from "../lib/market/sale";

const ENABLED = process.env.CATALOG_E2E === "1";
const ZENFLOWS = process.env.CATALOG_ZENFLOWS_URL ?? "";
const LOSH = process.env.CATALOG_LOSH_ID ?? "";
const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";

type Kind = "products" | "designs";
type Mode = "all" | "on" | "off";

interface World {
  spec: Record<Kind, string>;
  onSale: Record<Kind, string[]>;
  notId: boolean;
}

async function gql(request: APIRequestContext, query: string, variables: unknown = {}) {
  const res = await request.post(ZENFLOWS, { data: { query, variables } });
  return res.json();
}

async function world(request: APIRequestContext): Promise<World> {
  const specs = await gql(
    request,
    "{ instanceVariables { specs { specProjectProduct { id } specProjectDesign { id } } } }"
  );
  const s = specs.data.instanceVariables.specs;
  const market = createMarketClient({ baseUrl: BASE });
  const scene = await market.browse();
  if (!scene.ok) throw new Error("marketplace unreachable: " + scene.reason);
  const [products, listings] = await Promise.all([market.catalog(), market.buildListings()]);
  if (!products.ok) throw new Error("store unreachable: " + products.reason);
  const probe = await gql(
    request,
    "query($f: EconomicResourceFilterParams) { economicResources(first: 1, filter: $f) { pageInfo { totalCount } } }",
    { f: { notId: [s.specProjectProduct.id] } }
  );
  return {
    spec: { products: s.specProjectProduct.id, designs: s.specProjectDesign.id },
    onSale: {
      products: Object.keys(productOffers(products.data)),
      designs: Object.keys(listings.ok ? designOffers(listings.data) : {}),
    },
    notId: !probe.errors,
  };
}

// The filter the catalog page should send for the URL it is on.
function expectedFilter(w: World, kind: Kind, url: URL) {
  const mode = (url.searchParams.get("sale") ?? "all") as Mode;
  const tags = url.searchParams.get("tags");
  const f: Record<string, unknown> = { conformsTo: [w.spec[kind]], notCustodian: [LOSH] };
  if (url.searchParams.get("q")) f.name = url.searchParams.get("q");
  if (tags) f.classifiedAs = tags.split(",").map(t => encodeURI(t));
  for (const k of ["nearLat", "nearLong", "nearDistanceKm"])
    if (url.searchParams.get(k)) f[k] = url.searchParams.get(k);
  const ids = w.onSale[kind];
  if (mode === "on") {
    if (!ids.length) return { mode, filter: null };
    f.id = ids;
  }
  if (mode === "off" && ids.length) f.notId = ids;
  return { mode, filter: f };
}

async function referenceTotal(request: APIRequestContext, filter: Record<string, unknown> | null) {
  if (!filter) return 0;
  const r = await gql(
    request,
    "query($f: EconomicResourceFilterParams) { economicResources(first: 1, filter: $f) { pageInfo { totalCount } } }",
    { f: filter }
  );
  if (r.errors) throw new Error(JSON.stringify(r.errors));
  return r.data.economicResources.pageInfo.totalCount as number;
}

const TOTAL_LABEL: Record<Kind, string> = { products: "Total Products", designs: "Open Designs" };
const SALE_LABEL: Record<Kind, string> = { products: "On sale", designs: "Buildable" };

function stat(page: Page, label: string) {
  return page.locator("span", { hasText: new RegExp(`^${label}$`) }).locator("xpath=preceding-sibling::span[1]");
}

// Checks what the page shows for its current URL against Zenflows.
async function checkPage(page: Page, request: APIRequestContext, w: World, kind: Kind) {
  const url = new URL(page.url());
  const { mode, filter } = expectedFilter(w, kind, url);
  const expected = await referenceTotal(request, filter);
  await expect(stat(page, TOTAL_LABEL[kind]), `total for ${url.search}`).toHaveText(String(expected), {
    timeout: 30000,
  });
  const cards = page.locator('[class*="grid"] > a');
  if (expected === 0) {
    await expect(page.getByText(/match your filters|Nothing on sale yet|No maker has listed/)).toBeVisible();
    return expected;
  }
  await expect(cards).toHaveCount(Math.min(expected, 12), { timeout: 30000 });
  const offers = page.getByTestId("catalog-offer");
  if (mode === "on") await expect(offers).toHaveCount(Math.min(expected, 12));
  if (mode === "off") await expect(offers).toHaveCount(0);
  return expected;
}

async function choose(page: Page, mode: Mode) {
  // The radio follows the URL, so it turns checked only once the route changed.
  const radio = page.getByTestId(`catalog-sale-${mode}`);
  if (!(await radio.isChecked())) await radio.click();
  if (mode === "all") await expect(page).not.toHaveURL(/[?&]sale=/);
  else await expect(page).toHaveURL(new RegExp(`[?&]sale=${mode}`));
  await expect(radio).toBeChecked();
}

// For the page's current filters: All = On sale + Not on sale, each matching Zenflows.
async function checkPartition(page: Page, request: APIRequestContext, w: World, kind: Kind) {
  await choose(page, "all");
  const all = await checkPage(page, request, w, kind);
  await choose(page, "on");
  const on = await checkPage(page, request, w, kind);
  if (w.notId) {
    await choose(page, "off");
    const off = await checkPage(page, request, w, kind);
    expect(on + off, `on + off = all for ${page.url()}`).toBe(all);
    // eslint-disable-next-line no-console
    console.log(`${kind} ${new URL(page.url()).search || "(no filter)"}: all=${all} on=${on} off=${off}`);
  } else {
    expect(on).toBeLessThanOrEqual(all);
    // eslint-disable-next-line no-console
    console.log(`${kind} ${new URL(page.url()).search || "(no filter)"}: all=${all} on=${on} (off skipped: no notId)`);
  }
  await choose(page, "all");
}

async function openSection(page: Page, label: string) {
  const header = page
    .locator("aside, div")
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .first();
  await header.click();
}

async function toggleOption(page: Page, name: string) {
  await page.getByRole("checkbox", { name, exact: true }).first().click();
}

test.describe("catalog: marketplace facet with every filter", () => {
  test.skip(!ENABLED, "set CATALOG_E2E=1, TEST_BASE_URL, CATALOG_ZENFLOWS_URL and CATALOG_LOSH_ID");
  test.describe.configure({ mode: "serial" });
  test.setTimeout(240000);

  let w: World;
  test.beforeAll(async ({ request }) => {
    w = await world(request);
    // eslint-disable-next-line no-console
    console.log(`on sale: ${w.onSale.products.length} products, ${w.onSale.designs.length} designs; notId: ${w.notId}`);
  });

  test("the old marketplace URLs land on the catalog, already narrowed to what is on sale", async ({ page }) => {
    await page.goto("/market");
    await expect(page).toHaveURL(/\/products\?sale=on$/);
    await expect(page.getByTestId("catalog-sale-on")).toBeChecked();
    await page.goto("/market?view=build");
    await expect(page).toHaveURL(/\/designs\?sale=on$/);
    await page.goto("/market/build");
    await expect(page).toHaveURL(/\/designs\?sale=on$/);
    // No separate Marketplace entry in the top bar any more.
    await expect(page.locator("header nav").getByRole("link", { name: "Marketplace" })).toHaveCount(0);
  });

  for (const kind of ["products", "designs"] as Kind[]) {
    test(`${kind}: the facet, the on-sale count and the price line`, async ({ page, request }) => {
      await page.goto(`/${kind}`);
      await expect(page.getByTestId("catalog-sale-all")).toBeChecked();
      await expect(stat(page, SALE_LABEL[kind])).toHaveText(String(w.onSale[kind].length), { timeout: 30000 });
      await checkPartition(page, request, w, kind);
      // Every card on sale carries its price line, and only those.
      await choose(page, "on");
      const offers = page.getByTestId("catalog-offer");
      for (const id of await offers.evaluateAll(els => els.map(e => e.getAttribute("data-resource")))) {
        expect(w.onSale[kind]).toContain(id);
      }
      // Reset clears the facet with the rest.
      await page.getByRole("button", { name: "Reset" }).click();
      await expect(page).not.toHaveURL(/sale=/);
    });

    test(`${kind}: search and sort combine with the facet`, async ({ page, request }) => {
      await page.goto(`/${kind}`);
      await checkPage(page, request, w, kind);
      // Search for a word of the first card's title.
      const title = (await page.locator('[class*="grid"] > a h3').first().innerText()).split(/\s+/)[0];
      const search = page.getByRole("searchbox").first();
      await search.fill(title);
      await search.press("Enter");
      await expect(page).toHaveURL(new RegExp(`[?&]q=${encodeURIComponent(title)}`));
      await checkPartition(page, request, w, kind);
      for (const label of ["A–Z", "Z–A", "Latest"]) {
        await page
          .getByRole("button", { name: /Latest|A–Z|Z–A/ })
          .first()
          .click();
        await page.getByRole("button", { name: label, exact: true }).last().click();
        await expect(page).toHaveURL(new RegExp(`sort=${encodeURIComponent(label)}`));
        await checkPage(page, request, w, kind);
      }
    });
  }

  const TAG_FILTERS: Record<
    Kind,
    Array<{ section: string; option?: string; toggle?: string; radio?: string; chip?: string }>
  > = {
    products: [
      { section: "Machines Needed", option: "3D Printer" },
      { section: "Materials", option: "PLA" },
      { section: "Repairability", toggle: "Repair Info Available" },
      { section: "Categories & Tags", chip: "Electronics" },
      { section: "Power Compatibility", option: "220-240V AC" },
    ],
    designs: [
      { section: "Machines Needed", option: "3D Printer" },
      { section: "Materials Needed", option: "PLA" },
      { section: "License", option: "CERN-OHL-S v2" },
      { section: "Manufacturability", radio: "Can be manufactured" },
      { section: "Complexity", option: "Beginner" },
      { section: "Categories & Tags", chip: "Electronics" },
      { section: "Power Compatibility", option: "230V AC" },
    ],
  };

  for (const kind of ["products", "designs"] as Kind[]) {
    for (const f of TAG_FILTERS[kind]) {
      const what = f.option ?? f.toggle ?? f.radio ?? f.chip;
      test(`${kind}: ${f.section} → ${what}, with the facet`, async ({ page, request }) => {
        await page.goto(`/${kind}`);
        await checkPage(page, request, w, kind);
        const before = page.url();
        // "Machines Needed" and the facet start open; the others open on click.
        if (!["Machines Needed", "Manufacturability"].includes(f.section)) await openSection(page, f.section);
        if (f.option) await toggleOption(page, f.option);
        if (f.toggle) await page.getByText(f.toggle, { exact: true }).click();
        if (f.radio) await page.getByText(f.radio, { exact: true }).click();
        if (f.chip) await page.getByRole("button", { name: `+ ${f.chip}` }).click();
        await expect.poll(() => page.url()).not.toBe(before);
        await expect(page).toHaveURL(/[?&]tags=/);
        await checkPartition(page, request, w, kind);
      });
    }
  }
});
