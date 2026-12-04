// SPDX-License-Identifier: AGPL-3.0-or-later
// /notification (#981): one feed by time, what needs the person on top, filters,
// mark all as read, and no sideways scroll on a phone. The inbox is mocked.
import { expect, Page } from "@playwright/test";
import { storageObject, test } from "./fixtures/test";

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

// One message of every kind the GUI sends, newest first by design except the
// new order, which is older than a citation but still needs the seller.
function inbox() {
  const message = (id: number, subject: string, ago: number, read: boolean, body: Record<string, unknown>) => ({
    id,
    sender: "someone",
    read,
    content: { subject, data: minutesAgo(ago), message: body },
  });
  return [
    message(1, "Project cited", 10, true, {
      proposalID: "CITING",
      originalResourceID: "MINE",
      originalResourceName: "Cable clip",
      proposerName: "Carla",
    }),
    message(2, "marketNewOrder", 60, false, {
      kind: "stock",
      orderId: "order-1",
      itemId: "lamp",
      itemName: "Recycled lamp",
      buyerName: "Anna",
      totalEur: 24,
    }),
    message(3, "contributionRequest", 120, false, {
      proposalID: "P-REQ",
      originalResourceID: "lamp",
      originalResourceName: "Recycled lamp",
      proposerName: "Bob",
      text: "A **taller** shade",
    }),
    message(4, "marketAfterSale", 60 * 26, false, {
      event: "requested",
      caseKind: "return",
      kind: "stock",
      orderId: "order-2",
      itemId: "lamp",
      itemName: "Recycled lamp",
      actorName: "Dario",
    }),
    message(5, "contributionAccepted", 60 * 30, true, {
      proposalID: "P-ACC",
      originalResourceID: "shade",
      originalResourceName: "Lamp shade",
      ownerName: "Olga",
    }),
    message(6, "contributionRejected", 60 * 50, true, {
      proposalID: "P-REJ",
      originalResourceID: "base",
      originalResourceName: "Lamp base",
      ownerName: "Olga",
    }),
    message(7, "marketOrderFulfilled", 60 * 24 * 3, true, {
      kind: "build",
      orderId: "order-3",
      itemId: "chair",
      itemName: "Folding chair",
      sellerName: "Sam",
    }),
    message(8, "addedAsContributor", 60 * 24 * 12, true, {
      projectOwnerId: "olga",
      projectOwnerName: "Olga",
      resourceID: "TABLE",
      resourceName: "Garden table",
      text: "",
    }),
  ];
}

// The page under test, not the backend: the session check (personCheck) answers
// for the test user, and the feed's own lookups (proposal statuses, project
// names) find nothing, so rows fall back to unread. Other queries go through.
async function mockSession(page: Page) {
  await page.route("**/zenflows/api", async route => {
    const body = route.request().postData() || "";
    if (body.includes("personCheck")) {
      await route.fulfill({
        json: {
          data: {
            personCheck: {
              id: storageObject.authId || "test-user",
              name: storageObject.authName || "Test",
              user: storageObject.authUsername || "test",
              email: storageObject.authEmail || "test@example.org",
              isVerified: true,
              note: "",
              primaryLocation: null,
              images: [],
            },
          },
        },
      });
    } else if (/: (proposal|economicResource)\(id: \$p0\)/.test(body)) {
      await route.fulfill({ json: { data: {} } });
    } else {
      await route.continue();
    }
  });
}

async function mockInbox(page: Page, messages: unknown[]) {
  await mockSession(page);
  const setRead: number[] = [];
  await page.route("**/inbox/read", route => route.fulfill({ json: { messages, request_id: 50, success: true } }));
  await page.route("**/inbox/count-unread", route =>
    route.fulfill({ json: { count: (messages as Array<{ read: boolean }>).filter(m => !m.read).length } })
  );
  // The seller's sales: order-1 still to fulfil, a return awaiting an answer on order-2.
  await page.route("**/api/market/market/store/seller", route =>
    route.fulfill({
      json: {
        person: "me",
        listings: [],
        catalog: [],
        orders: [{ id: "order-1", status: "pending", captured: true, kind: "stock", receipt: null }],
        cases: [{ id: "case-1", order_id: "order-2", kind: "return", status: "requested", reason: "", created_at: "" }],
      },
    })
  );
  await page.route("**/inbox/set-read", async route => {
    setRead.push(JSON.parse(route.request().postData() || "{}").message_id);
    await route.fulfill({ json: { success: true } });
  });
  return setRead;
}

test.describe("Notification", () => {
  let page: Page;
  test.beforeEach(async ({ context }) => {
    // Signed in before any page script runs. Logging in on the home page and
    // then leaving can abort its profile request, and AuthContext drops the
    // session on any error.
    await context.addInitScript(keys => {
      for (const [k, v] of Object.entries(keys)) if (v) localStorage.setItem(k, v);
    }, storageObject);
    page = await context.newPage();
  });

  test("puts a new order first, then everything by day, one sentence per row", async () => {
    await mockInbox(page, inbox());
    await page.goto("/notification");
    const rows = page.locator("li[data-testid]");
    await expect(rows).toHaveCount(8, { timeout: 30000 });
    // The unhandled order, request and return come before the newer citation.
    await expect(rows.first()).toHaveAttribute("data-testid", "market-notice-marketNewOrder");
    await expect(rows.first()).toContainText("Anna bought Recycled lamp for €24.00");
    await expect(page.getByTestId("notification-group-todo").locator("li")).toHaveCount(3);
    await expect(page.getByTestId("notification-group-today")).toContainText(
      "Carla included Cable clip in one of their projects"
    );
    // The citation leads to the project that included it (was a broken /proposal link).
    await expect(
      page.getByTestId("notice-project-cited").getByRole("link", { name: "See their project" })
    ).toHaveAttribute("href", "/project/CITING");
    // Markdown in the request is rendered, the actor is named once.
    const request = page.getByTestId("notice-contributionrequest");
    await expect(request.locator("strong")).toHaveText("taller");
    await expect(request.getByText("Bob", { exact: true })).toHaveCount(1);
    await expect(page.getByTestId("notification-summary")).toHaveText("3 unread, 3 to do");
  });

  test("filters by marketplace and to do", async () => {
    await mockInbox(page, inbox());
    await page.goto("/notification");
    await expect(page.locator("li[data-testid]")).toHaveCount(8, { timeout: 30000 });
    await page.getByTestId("notification-filter-marketplace").click();
    await expect(page.getByTestId("notification-filter-marketplace")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("li[data-testid]")).toHaveCount(3);
    await expect(page.locator("li[data-testid^=notice-]")).toHaveCount(0);
    await page.getByTestId("notification-filter-todo").click();
    await expect(page.locator("li[data-todo]")).toHaveCount(3);
    await expect(page.locator("li[data-testid]")).toHaveCount(3);
  });

  test("marks every unread message read at once", async () => {
    const setRead = await mockInbox(page, inbox());
    await page.goto("/notification");
    await page.getByRole("button", { name: "Mark all as read" }).click();
    await expect.poll(() => setRead.slice().sort()).toEqual([2, 3, 4]);
  });

  test("fits a phone without sideways scrolling", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockInbox(page, inbox());
    await page.goto("/notification");
    await expect(page.locator("li[data-testid]")).toHaveCount(8, { timeout: 30000 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBe(0);
    await expect(page.locator("li[data-testid]").first()).toHaveAttribute(
      "data-testid",
      "market-notice-marketNewOrder"
    );
  });

  test("should show empty state when no notifications", async () => {
    await mockInbox(page, []);
    await page.goto("/notification");
    await expect(page.getByText("No notifications yet")).toBeVisible({ timeout: 30000 });
  });

  test("should hide mark all as read when all read", async () => {
    await mockInbox(
      page,
      inbox().map(m => ({ ...m, read: true }))
    );
    await page.goto("/notification");
    await expect(page.getByTestId("notification-summary")).toHaveText(/^All read/, { timeout: 30000 });
    await expect(page.getByRole("button", { name: /Mark all as read/ })).toHaveCount(0);
  });
});
