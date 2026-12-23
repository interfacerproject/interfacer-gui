// SPDX-License-Identifier: AGPL-3.0-or-later
// /notification as data (#981): one feed by time, "to do" until really handled.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildFeed,
  feedCounts,
  groupFeed,
  InboxMessage,
  missingNameIds,
  needsSales,
  pendingProposalIds,
} from "../../lib/notifications/feed";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadSales } from "../../lib/notifications/sales";
import { sentenceParts, SLOT_MARKERS, timeAgo } from "../../lib/notifications/time";
import { MessageSubject } from "../../lib/notifications/types";
import { MarketSubject } from "../../lib/market/notify";
import type { SellerOrder } from "../../lib/market/types";

const NOW = new Date("2026-12-04T15:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3600_000).toISOString();
let nextId = 1;
const msg = (subject: string, message: any, hoursAgo: number, read = false, sender = "s"): InboxMessage => ({
  id: nextId++,
  sender,
  read,
  content: { subject, data: ago(hoursAgo), message },
});

const request = (proposalID: string, h: number, read = false) =>
  msg(
    MessageSubject.CONTRIBUTION_REQUEST,
    { proposalID, originalResourceID: "lamp", originalResourceName: "Lamp", proposerName: "Bob", text: "A shade" },
    h,
    read
  );
const newOrder = (orderId: string, h: number, read = false) =>
  msg(
    MarketSubject.NEW_ORDER,
    { kind: "stock", orderId, itemId: "lamp", itemName: "Lamp", buyerName: "Anna", totalEur: 24 },
    h,
    read
  );
const order = (id: string, extra: Partial<SellerOrder> = {}): SellerOrder =>
  ({ id, status: "pending", captured: true, kind: "stock", receipt: null, ...extra } as SellerOrder);

test("newest first across kinds; a new order is not buried under older contribution messages", () => {
  const feed = buildFeed([
    request("p1", 24 * 6, true),
    msg(
      MessageSubject.PROJECT_CITED,
      { proposalID: "theirs", originalResourceID: "lamp", originalResourceName: "Lamp", proposerName: "Carla" },
      24 * 3,
      true
    ),
    newOrder("o1", 1),
  ]);
  assert.deepEqual(
    feed.map(i => i.subject),
    [MarketSubject.NEW_ORDER, MessageSubject.PROJECT_CITED, MessageSubject.CONTRIBUTION_REQUEST]
  );
});

test("a request stays to do while the proposal is pending, even once read; decided requests are not", () => {
  const feed = buildFeed([request("pending", 5, true), request("accepted", 4, false), request("refused", 3, true)], {
    proposals: { pending: "PENDING", accepted: "ACCEPTED", refused: "REFUSED" },
  });
  const byId = Object.fromEntries(feed.map(i => [i.action.href, i]));
  assert.equal(byId["/proposal/pending"].todo, true);
  assert.equal(byId["/proposal/pending"].action.label, "Review proposal");
  assert.ok(byId["/proposal/pending"].hint, "a pending request says what to do");
  assert.equal(byId["/proposal/accepted"].todo, false);
  assert.deepEqual(byId["/proposal/accepted"].outcome, { label: "Accepted", tone: "positive" });
  assert.deepEqual(byId["/proposal/refused"].outcome, { label: "Declined", tone: "neutral" });
  assert.equal(byId["/proposal/refused"].action.label, "Open proposal");
  assert.equal(byId["/proposal/refused"].hint, undefined);
});

test("without statuses, unread stands in for to do", () => {
  const feed = buildFeed([request("a", 2, false), request("b", 1, true), newOrder("o", 1, false)]);
  assert.deepEqual(
    feed
      .filter(i => i.todo)
      .map(i => i.action.href)
      .sort(),
    ["/market/selling", "/proposal/a"]
  );
});

test("a new order is to do until fulfilled and signed; done or canceled orders are not", () => {
  const sales = {
    orders: {
      open: order("open"),
      signing: order("signing", { receipt: { zenflows_sync: { status: "pending" } } as any }),
      done: order("done", { receipt: { zenflows_sync: { status: "done" } } as any }),
      canceled: order("canceled", { status: "canceled" }),
    },
    requested: new Set<string>(),
  };
  const feed = buildFeed(
    ["open", "signing", "done", "canceled", "unknown"].map((id, i) => newOrder(id, i + 1, true)),
    { sales }
  );
  assert.deepEqual(
    feed.filter(i => i.todo).map(i => `${i.sentence}|${i.amount}|${i.action.label}`),
    Array(2).fill("{{actor}} bought {{object}} for {{amount}}|€24.00|Fulfil in Selling")
  );
  assert.deepEqual(
    feed.filter(i => !i.todo).map(i => i.outcome?.label),
    ["Fulfilled", "Cancelled", undefined],
    "handled orders say how they ended; an order Selling does not know has no outcome"
  );
});

test("a return request is to do only while it awaits the seller's answer", () => {
  const ask = (orderId: string) =>
    msg(
      MarketSubject.AFTERSALE,
      {
        event: "requested",
        caseKind: "return",
        kind: "stock",
        orderId,
        itemId: "x",
        itemName: "Lamp",
        actorName: "Anna",
      },
      1,
      true
    );
  const feed = buildFeed([ask("waiting"), ask("answered")], {
    sales: { orders: {}, requested: new Set(["waiting"]) },
  });
  const todo = feed.find(i => i.todo)!;
  const answered = feed.find(i => !i.todo)!;
  assert.equal(todo.sentence, "{{actor}} wants to return {{object}}");
  assert.equal(todo.action.label, "Answer in Selling");
  assert.equal(answered.outcome?.label, "Answered");
  assert.equal(answered.hint, undefined);
});

test("buyer-side and informational notices are never to do", () => {
  const feed = buildFeed([
    msg(
      MarketSubject.ORDER_FULFILLED,
      { kind: "stock", orderId: "o", itemId: "x", itemName: "Lamp", sellerName: "Sam" },
      1
    ),
    msg(
      MessageSubject.CONTRIBUTION_ACCEPTED,
      { proposalID: "p", originalResourceID: "fork", originalResourceName: "Shade", ownerName: "Olga" },
      1
    ),
    msg(
      MessageSubject.ADDED_AS_CONTRIBUTOR,
      { resourceID: "r", resourceName: "r", projectOwnerName: "Olga", text: "" },
      1
    ),
  ]);
  assert.ok(feed.every(i => !i.todo));
  assert.deepEqual(feed.map(i => i.action.href).sort(), ["/market/orders/o", "/project/r", "/proposal/p"]);
  assert.ok(feed.every(i => !i.outcome));
});

test("one sentence per row: the actor once, a verb, an object with its link", () => {
  const [cited] = buildFeed([
    msg(
      MessageSubject.PROJECT_CITED,
      { proposalID: "citing", originalResourceID: "mine", originalResourceName: "Cable clip", proposerName: "Carla" },
      1
    ),
  ]);
  assert.equal(cited.actorName, "Carla");
  assert.equal(cited.sentence, "{{actor}} included {{object}} in one of their projects");
  assert.deepEqual(cited.object, { name: "Cable clip", href: "/project/mine" });
  // Was /proposal/<project id> (a broken link): it is the citing project.
  assert.equal(cited.action.href, "/project/citing");
  const [added] = buildFeed([
    msg(
      MessageSubject.ADDED_AS_CONTRIBUTOR,
      { resourceID: "06H", resourceName: "06H", projectOwnerName: "Olga", text: "" },
      1
    ),
  ]);
  assert.equal(added.object.name, "", "older notices carried the id as the name");
});

test("sections: to do first in 'all', then today / this week / earlier; filters are by day only", () => {
  const items = buildFeed([newOrder("o", 1), request("p", 30, true), request("q", 24 * 10, true)], {
    proposals: { p: "ACCEPTED", q: "ACCEPTED" },
    sales: { orders: { o: order("o") }, requested: new Set() },
  });
  assert.deepEqual(
    groupFeed(items, "all", NOW).map(g => `${g.group}:${g.items.length}`),
    ["todo:1", "week:1", "earlier:1"]
  );
  assert.deepEqual(
    groupFeed(items, "marketplace", NOW).map(g => g.group),
    ["today"]
  );
  assert.deepEqual(
    groupFeed(items, "todo", NOW).map(g => g.group),
    ["today"]
  );
  assert.deepEqual(feedCounts(items), { all: 3, todo: 1, marketplace: 1, contributions: 2, unread: 1 });
});

test("unknown or malformed messages are skipped, not crashing the page", () => {
  const feed = buildFeed([
    { id: 1, sender: "s", read: false, content: { subject: "somethingElse", data: ago(1), message: {} } },
    {
      id: 2,
      sender: "s",
      read: false,
      content: { subject: MessageSubject.CONTRIBUTION_REQUEST, data: "not a date", message: {} },
    },
    { id: 3, sender: "s", read: false } as any,
    request("ok", 1),
  ]);
  assert.equal(feed.length, 1);
});

test("what to load: proposal ids of requests, sales only for seller notices", () => {
  const messages = [request("a", 1), request("a", 2), request("b", 3)];
  assert.deepEqual(pendingProposalIds(messages), ["a", "b"]);
  assert.equal(needsSales(messages), false);
  assert.equal(needsSales([newOrder("o", 1)]), true);
  assert.equal(
    needsSales([
      msg(
        MarketSubject.ORDER_FULFILLED,
        { kind: "stock", orderId: "o", itemId: "x", itemName: "L", sellerName: "S" },
        1
      ),
    ]),
    false
  );
});

// Every message kind, for the copy checks below.
function everyKind(): InboxMessage[] {
  const m = (subject: string, message: any) => msg(subject, message, 1);
  const market = { kind: "stock", orderId: "o", itemId: "i", itemName: "Lamp" };
  return [
    request("p", 1),
    m(MessageSubject.CONTRIBUTION_ACCEPTED, { proposalID: "p", originalResourceName: "Shade", ownerName: "O" }),
    m(MessageSubject.CONTRIBUTION_REJECTED, { proposalID: "p", originalResourceName: "Shade", ownerName: "O" }),
    m(MessageSubject.PROJECT_CITED, { proposalID: "c", originalResourceName: "Clip", proposerName: "C" }),
    m(MessageSubject.ADDED_AS_CONTRIBUTOR, { resourceID: "r", resourceName: "Table", projectOwnerName: "O", text: "" }),
    ...["stock", "build"].flatMap(kind => [
      m(MarketSubject.NEW_ORDER, { ...market, kind, buyerName: "A", totalEur: 5 }),
      m(MarketSubject.NEW_ORDER, { ...market, kind, buyerName: "A" }),
      m(MarketSubject.ORDER_FULFILLED, { ...market, kind, sellerName: "S" }),
    ]),
    ...(["requested", "withdrawn", "accepted", "rejected", "refunded"] as const).flatMap(event =>
      (["return", "cancellation"] as const).flatMap(caseKind => [
        m(MarketSubject.AFTERSALE, { ...market, event, caseKind, actorName: "D", amountCents: 100 }),
        m(MarketSubject.AFTERSALE, { ...market, event, caseKind, actorName: "D" }),
      ])
    ),
  ];
}

test("every text the feed shows is translated, with the same name slots in each language", () => {
  const locales = ["en", "it", "de", "fr"].map(l => ({
    l,
    keys: JSON.parse(readFileSync(join(__dirname, `../../public/locales/${l}/notificationProps.json`), "utf8")),
  }));
  const handled = {
    proposals: { p: "ACCEPTED" },
    sales: {
      orders: { o: order("o", { receipt: { zenflows_sync: { status: "done" } } as any }) },
      requested: new Set<string>(),
    },
  };
  const items = [...buildFeed(everyKind()), ...buildFeed(everyKind(), handled)];
  const texts = new Set<string>();
  for (const i of items) {
    texts.add(i.sentence);
    texts.add(i.action.label);
    if (i.hint) texts.add(i.hint);
    if (i.outcome) texts.add(i.outcome.label);
  }
  const slots = (text: string) => (text.match(/\{\{\w+\}\}/g) || []).sort().join(" ");
  for (const text of Array.from(texts)) {
    for (const { l, keys } of locales) {
      assert.ok(typeof keys[text] === "string", `${l} is missing "${text}"`);
      assert.equal(slots(keys[text]), slots(text), `${l} "${text}" has other slots`);
    }
  }
  // Each sentence shows the actor and the object; the amount whenever there is one.
  for (const i of items) {
    assert.match(i.sentence, /\{\{actor\}\}/);
    assert.match(i.sentence, /\{\{object\}\}/);
    assert.equal(i.sentence.includes("{{amount}}"), !!i.amount, i.sentence);
  }
});

test("sentences split into text and name slots in the language's own order", () => {
  const it = "{{actor}} ti ha rimborsato {{amount}} per {{object}}"
    .replace("{{actor}}", SLOT_MARKERS.actor)
    .replace("{{amount}}", SLOT_MARKERS.amount)
    .replace("{{object}}", SLOT_MARKERS.object);
  assert.deepEqual(
    sentenceParts(it).map(p => p.slot ?? p.text),
    ["actor", " ti ha rimborsato ", "amount", " per ", "object"]
  );
  // An untranslated key still splits.
  assert.deepEqual(
    sentenceParts("{{actor}} bought {{object}}").map(p => p.slot ?? p.text),
    ["actor", " bought ", "object"]
  );
  // Other braces are just text.
  assert.deepEqual(
    sentenceParts("x {{name}} y").map(p => p.slot ?? p.text),
    ["x {{name}} y"]
  );
});

test("times are short and localized, then a date", () => {
  const at = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
  assert.equal(timeAgo(at(0), NOW, "en"), "now");
  assert.equal(timeAgo(at(5), NOW, "en"), "5 min. ago");
  assert.equal(timeAgo(at(60 * 24), NOW, "en"), "yesterday");
  assert.equal(timeAgo(at(60 * 24), NOW, "it"), "ieri");
  assert.equal(timeAgo(at(60 * 24 * 3), NOW, "en"), "3 days ago");
  assert.equal(timeAgo(at(60 * 24 * 10), NOW, "en"), "Nov 24");
  assert.equal(timeAgo(new Date("2025-03-03T10:00:00Z"), NOW, "it"), "3 mar 2025");
});

test("a project name sent as its id (older GUIs) is looked up, never shown as an id", () => {
  const ID = "06H3ZK0M3VJ6ZQ8X2Y7W5T4R1P";
  const cited = msg(
    MessageSubject.PROJECT_CITED,
    { proposalID: "citing", originalResourceID: ID, originalResourceName: ID, proposerName: "Carla" },
    1
  );
  const added = msg(
    MessageSubject.ADDED_AS_CONTRIBUTOR,
    { resourceID: "T", resourceName: "T", projectOwnerName: "Olga", text: "" },
    2
  );
  const named = request("p", 3);
  assert.deepEqual(missingNameIds([cited, added, named, newOrder("o", 1)]).sort(), [ID, "T"].sort());
  // Before the lookup (or if it fails): no name, the row says "a project".
  assert.deepEqual(
    buildFeed([cited, added]).map(i => i.object.name),
    ["", ""]
  );
  // After it: the real names.
  assert.deepEqual(
    buildFeed([cited, added], { names: { [ID]: "Cable clip", T: "Garden table" } }).map(i => i.object.name),
    ["Cable clip", "Garden table"]
  );
  // A real name is kept as sent.
  assert.equal(buildFeed([named], { names: { lamp: "Other" } })[0].object.name, "Lamp");
});

test("the seller's sales are read in their marketplace session: the seller route refuses anyone else", async () => {
  let connected = false;
  const market = {
    connect: async () => {
      connected = true;
      return { ok: true as const, data: {} as any };
    },
    sellerDashboard: async () =>
      connected
        ? {
            ok: true as const,
            data: {
              orders: [order("o1", { status: "canceled" }), order("o2", { open_case: { status: "requested" } as any })],
              cases: [
                { order_id: "o3", status: "requested" },
                { order_id: "o1", status: "refunded" },
              ],
            } as any,
          }
        : { ok: false as const, reason: "Unauthorized" },
  };
  const sales = await loadSales(market);
  assert.deepEqual(Object.keys(sales.orders), ["o1", "o2"]);
  assert.deepEqual(Array.from(sales.requested).sort(), ["o2", "o3"]);
  // Unread, but its order was cancelled: nothing to do any more.
  const [row] = buildFeed([newOrder("o1", 24)], { sales });
  assert.equal(row.todo, false);
  assert.equal(row.outcome?.label, "Cancelled");
  // No session: the feed falls back to unread (the page keeps working).
  await assert.rejects(
    loadSales({ ...market, connect: async () => ({ ok: false as const, reason: "authorization_denied" }) }),
    /authorization_denied/
  );
});

test("a service sold on its own is booked and delivered, never bought or handed over", () => {
  const [booked] = buildFeed([
    msg(
      MarketSubject.NEW_ORDER,
      {
        kind: "stock",
        offer: "service",
        orderId: "o1",
        itemId: "s1",
        itemName: "Repair",
        buyerName: "Anna",
        totalEur: 40,
      },
      1
    ),
  ]);
  assert.equal(booked.sentence, "{{actor}} booked {{object}} for {{amount}}");
  assert.equal(booked.hint, "Perform the service, then mark it delivered in Selling.");
  const [delivered] = buildFeed([
    msg(
      MarketSubject.ORDER_FULFILLED,
      { kind: "stock", offer: "service", orderId: "o1", itemId: "s1", itemName: "Repair", sellerName: "Sam" },
      1
    ),
  ]);
  assert.equal(delivered.sentence, "{{actor}} delivered {{object}}");
  const [product] = buildFeed([newOrder("o2", 1)]);
  assert.equal(product.sentence, "{{actor}} bought {{object}} for {{amount}}");
});

test("asking to sell is to do for the administrator until read; the answer carries its reason", () => {
  const at = new Date("2026-12-23T10:00:00Z");
  const notice = (id: number, read: boolean, subject: string, message: object) => ({
    id,
    sender: "S",
    read,
    content: { subject, data: at, message },
  });
  const [refused, approved, seen, asked] = buildFeed([
    notice(1, false, "marketSellerRequest", { actorName: "Ada" }),
    notice(2, true, "marketSellerRequest", { actorName: "Ada" }),
    notice(3, false, "marketSellerDecision", { actorName: "Bo", approved: true }),
    notice(4, false, "marketSellerDecision", { actorName: "Bo", approved: false, reason: "Tell us more" }),
  ]);
  assert.deepEqual([asked.todo, asked.action.href, asked.category], [true, "/market/sellers", "marketplace"]);
  assert.equal(seen.todo, false);
  assert.deepEqual([approved.todo, approved.kind, approved.quote], [false, "accepted", undefined]);
  assert.deepEqual([refused.kind, refused.quote], ["declined", "Tell us more"]);
});
