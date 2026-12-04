// SPDX-License-Identifier: AGPL-3.0-or-later
// /notification as data (#981): one feed by time, "to do" until really handled.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildFeed,
  feedCounts,
  groupFeed,
  InboxMessage,
  needsSales,
  pendingProposalIds,
} from "../../lib/notifications/feed";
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
  assert.equal(byId["/proposal/pending"].action.label, "Decide");
  assert.equal(byId["/proposal/accepted"].todo, false);
  assert.equal(byId["/proposal/accepted"].outcome, "Accepted");
  assert.equal(byId["/proposal/refused"].outcome, "Rejected");
  assert.equal(byId["/proposal/refused"].action.label, "Open the proposal");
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
    feed.filter(i => i.todo).map(i => i.subject + ":" + i.amount),
    [`${MarketSubject.NEW_ORDER}:€24.00`, `${MarketSubject.NEW_ORDER}:€24.00`]
  );
  assert.equal(feed.filter(i => i.todo).length, 2);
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
  assert.deepEqual(feed.map(i => `${i.todo}:${i.verb}`).sort(), ["false:asks to return", "true:asks to return"]);
  assert.equal(feed.filter(i => i.todo).length, 1);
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
  assert.equal(cited.verb, "included your project");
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
