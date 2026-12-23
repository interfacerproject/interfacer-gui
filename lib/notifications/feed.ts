// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The notification feed as plain data: one row per inbox message, newest
// first, grouped by day, with the rows that still need the receiver's action
// ("to do") on top. A row is "to do" until the thing is really handled — the
// proposal decided, the order fulfilled, the request answered — even after the
// message was read. When that status could not be loaded, unread stands in.
//
// Text comes back as English i18n keys (namespace notificationProps); the
// page translates them.

import dayjs from "../dayjs";
import { eur, eurCents, SaleStep, saleStep } from "../market/format";
import {
  isMarketSubject,
  MarketNoticeMessage,
  MarketSubject,
  marketNoticeLink,
  SellerNoticeMessage,
  toSeller,
} from "../market/notify";
import type { SellerOrder } from "../market/types";
import { AddedAsContributorNotification, MessageSubject, ProposalNotification } from "./types";

export interface InboxMessage {
  id: number;
  sender: string;
  read: boolean;
  content: { subject: string; data: Date | string; message: any };
}

export type FeedCategory = "marketplace" | "contributions";
export type FeedFilter = "all" | "todo" | FeedCategory;
export type FeedGroup = "todo" | "today" | "week" | "earlier";

// What is known about the things the messages point to. Undefined = not loaded
// (or failed): those rows fall back to unread.
export interface FeedStatus {
  /** proposal id → PENDING | ACCEPTED | REFUSED */
  proposals?: Record<string, string>;
  /** resource id → name, for messages sent without the project's name (older GUIs put its id there). */
  names?: Record<string, string>;
  /** The receiver's sales, when they sell: orders by id, and the ids of orders with a request awaiting an answer. */
  sales?: { orders: Record<string, SellerOrder>; requested: Set<string> };
}

// What the row's badge shows: the kind of event, independent of wording.
export type NoticeKind =
  | "order"
  | "build"
  | "delivered"
  | "return"
  | "cancel"
  | "refund"
  | "proposal"
  | "accepted"
  | "declined"
  | "cited"
  | "added"
  | "withdrawn";

export interface FeedItem {
  id: number;
  unread: boolean;
  todo: boolean;
  at: Date;
  category: FeedCategory;
  subject: string;
  kind: NoticeKind;
  actorId: string;
  actorName: string;
  /**
   * i18n key of the whole sentence, with {{actor}}, {{object}} and
   * {{amount}} placeholders, so each language can order the words.
   */
  sentence: string;
  /** Empty name: the row shows "a project". */
  object: { name: string; href?: string };
  /** Amount, already formatted. */
  amount?: string;
  /** i18n key: one line on what to do next, only while there is something to do. */
  hint?: string;
  /** Text the actor wrote (contribution requests), Markdown. */
  quote?: string;
  /** How it ended, once handled (i18n key). */
  outcome?: { label: string; tone: "positive" | "neutral" };
  action: { label: string; href: string };
  testid: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

// Older GUIs sent the project's id where its name goes, or nothing. Such a
// name is looked up (status.names); until then, or if that fails, the row
// says "a project" rather than showing an id.
const nameMissing = (name: unknown, id: string) => !str(name).trim() || str(name) === id;

function objectName(name: unknown, id: string, status: FeedStatus): string {
  if (!nameMissing(name, id)) return str(name);
  return (id && status.names?.[id]) || "";
}

function contributionItem(m: InboxMessage, status: FeedStatus): FeedItem | null {
  const subject = m.content.subject;
  const base = {
    id: m.id,
    unread: !m.read,
    at: new Date(m.content.data),
    category: "contributions" as const,
    subject,
    actorId: m.sender,
    testid: `notice-${subject.replace(/\s+/g, "-").toLowerCase()}`,
  };
  if (subject === MessageSubject.ADDED_AS_CONTRIBUTOR) {
    const p = (m.content.message || {}) as AddedAsContributorNotification;
    const id = str(p.resourceID);
    const name = objectName(p.resourceName, id, status);
    return {
      ...base,
      todo: false,
      kind: "added",
      actorName: str(p.projectOwnerName) || str(p.ownerName),
      sentence: "{{actor}} added you as a contributor to {{object}}",
      object: { name, href: id ? `/project/${id}` : undefined },
      hint: "You're now listed among its contributors.",
      action: { label: "Open project", href: id ? `/project/${id}` : "/" },
    };
  }
  const p = (m.content.message || {}) as ProposalNotification;
  const objectId = str(p.originalResourceID);
  const object = {
    name: objectName(p.originalResourceName, objectId, status),
    href: objectId ? `/project/${objectId}` : undefined,
  };
  const proposal = `/proposal/${p.proposalID}`;
  switch (subject) {
    case MessageSubject.CONTRIBUTION_REQUEST: {
      const state = status.proposals?.[p.proposalID];
      const todo = state === undefined ? !m.read : state === "PENDING";
      return {
        ...base,
        todo,
        kind: "proposal",
        actorName: str(p.proposerName),
        sentence: "{{actor}} proposed a contribution to {{object}}",
        object,
        quote: str(p.text) || undefined,
        hint: todo ? "Accept it to add their work to your project, or decline it." : undefined,
        outcome:
          state === "ACCEPTED"
            ? { label: "Accepted", tone: "positive" }
            : state === "REFUSED"
            ? { label: "Declined", tone: "neutral" }
            : undefined,
        action: { label: todo ? "Review proposal" : "Open proposal", href: proposal },
      };
    }
    case MessageSubject.CONTRIBUTION_ACCEPTED:
      return {
        ...base,
        todo: false,
        kind: "accepted",
        actorName: str(p.ownerName) || str(p.proposerName),
        sentence: "{{actor}} accepted your contribution {{object}}",
        object,
        action: { label: "Open proposal", href: proposal },
      };
    case MessageSubject.CONTRIBUTION_REJECTED:
      return {
        ...base,
        todo: false,
        kind: "declined",
        actorName: str(p.ownerName) || str(p.proposerName),
        sentence: "{{actor}} declined your contribution {{object}}",
        object,
        hint: "You can improve it and propose it again.",
        action: { label: "Open proposal", href: proposal },
      };
    case MessageSubject.PROJECT_CITED:
      // proposalID is the id of the project that included the receiver's one.
      return {
        ...base,
        todo: false,
        kind: "cited",
        actorName: str(p.proposerName),
        sentence: "{{actor}} included {{object}} in one of their projects",
        object,
        action: { label: "See their project", href: p.proposalID ? `/project/${p.proposalID}` : object.href || "/" },
      };
  }
  return null;
}

type MarketCopy = { kind: NoticeKind; sentence: string; hint?: string };

function marketCopy(subject: MarketSubject, msg: MarketNoticeMessage, amount: boolean): MarketCopy {
  const build = msg.kind === "build";
  const service = !build && msg.offer === "service";
  if (subject === MarketSubject.NEW_ORDER && service)
    return {
      kind: "order",
      sentence: amount ? "{{actor}} booked {{object}} for {{amount}}" : "{{actor}} booked {{object}}",
      hint: "Perform the service, then mark it delivered in Selling.",
    };
  if (subject === MarketSubject.ORDER_FULFILLED && service)
    return { kind: "delivered", sentence: "{{actor}} delivered {{object}}" };
  if (subject === MarketSubject.NEW_ORDER) {
    const sentence = build
      ? amount
        ? "{{actor}} ordered a build of {{object}} for {{amount}}"
        : "{{actor}} ordered a build of {{object}}"
      : amount
      ? "{{actor}} bought {{object}} for {{amount}}"
      : "{{actor}} bought {{object}}";
    return {
      kind: build ? "build" : "order",
      sentence,
      hint: build
        ? "Build it and hand it over, then sign the record in Selling."
        : "Hand it over, then sign the record in Selling.",
    };
  }
  if (subject === MarketSubject.ORDER_FULFILLED)
    return {
      kind: "delivered",
      sentence: build ? "{{actor}} built and handed over {{object}}" : "{{actor}} handed over {{object}}",
    };
  const ret = msg.caseKind === "return";
  switch (msg.event) {
    case "withdrawn":
      return { kind: "withdrawn", sentence: "{{actor}} withdrew their request on {{object}}" };
    case "accepted":
      return ret
        ? { kind: "return", sentence: "{{actor}} accepted your return of {{object}}" }
        : { kind: "cancel", sentence: "{{actor}} cancelled your order of {{object}}" };
    case "rejected":
      return { kind: "declined", sentence: "{{actor}} declined your request on {{object}}" };
    case "refunded":
      return {
        kind: "refund",
        sentence: amount ? "{{actor}} refunded you {{amount}} for {{object}}" : "{{actor}} refunded you for {{object}}",
      };
    default:
      return ret
        ? {
            kind: "return",
            sentence: "{{actor}} wants to return {{object}}",
            hint: "Accept or decline the return in Selling.",
          }
        : {
            kind: "cancel",
            sentence: "{{actor}} wants to cancel their order of {{object}}",
            hint: "Accept or decline the cancellation in Selling.",
          };
  }
}

// Asking to sell and its answer. The inbox alone cannot tell whether another
// administrator has already answered: a request is to do until it is read.
function sellerItem(m: InboxMessage): FeedItem {
  const subject = m.content.subject as MarketSubject;
  const msg = (m.content.message || {}) as SellerNoticeMessage;
  const base = {
    id: m.id,
    unread: !m.read,
    at: new Date(m.content.data),
    category: "marketplace" as const,
    subject,
    actorId: m.sender,
    actorName: str(msg.actorName),
    object: { name: "" },
    testid: `market-notice-${subject}`,
  };
  if (subject === MarketSubject.SELLER_REQUEST)
    return {
      ...base,
      todo: !m.read,
      kind: "proposal",
      sentence: "{{actor}} asks to sell on Interfacer",
      hint: m.read ? undefined : "They can't put anything on sale until you approve them.",
      action: { label: "Review request", href: "/market/sellers" },
    };
  return {
    ...base,
    todo: false,
    kind: msg.approved ? "accepted" : "declined",
    sentence: msg.approved ? "{{actor}} approved you as a seller" : "{{actor}} did not approve you as a seller",
    quote: str(msg.reason) || undefined,
    action: { label: msg.approved ? "Start selling" : "See details", href: "/market/start-selling" },
  };
}

function marketItem(m: InboxMessage, status: FeedStatus): FeedItem {
  const subject = m.content.subject as MarketSubject;
  const msg = (m.content.message || {}) as MarketNoticeMessage;
  const aftersale = subject === MarketSubject.AFTERSALE;
  const newOrder = subject === MarketSubject.NEW_ORDER;
  const forSeller = toSeller(subject, msg);
  const actionable = newOrder || (aftersale && msg.event === "requested");
  let todo = false;
  let handled: SaleStep | "answered" | undefined;
  if (actionable) {
    if (!status.sales) todo = !m.read;
    else if (newOrder) {
      const order = status.sales.orders[msg.orderId];
      const step = order ? saleStep(order) : undefined;
      todo = !!step && step !== "done" && step !== "canceled";
      if (step === "done" || step === "canceled") handled = step;
    } else {
      todo = status.sales.requested.has(msg.orderId);
      if (!todo) handled = "answered";
    }
  }
  const amount =
    // Only refunds and new orders name an amount in their sentence.
    aftersale && msg.event === "refunded" && typeof msg.amountCents === "number"
      ? eurCents(msg.amountCents)
      : newOrder && typeof msg.totalEur === "number"
      ? eur(msg.totalEur)
      : undefined;
  const copy = marketCopy(subject, msg, !!amount);
  return {
    id: m.id,
    unread: !m.read,
    todo,
    at: new Date(m.content.data),
    category: "marketplace",
    subject,
    kind: copy.kind,
    actorId: m.sender,
    actorName: str(aftersale ? msg.actorName : newOrder ? msg.buyerName : msg.sellerName),
    sentence: copy.sentence,
    object: { name: str(msg.itemName) },
    amount,
    hint: todo ? copy.hint : undefined,
    outcome:
      handled === "done"
        ? { label: "Fulfilled", tone: "positive" }
        : handled === "canceled"
        ? { label: "Cancelled", tone: "neutral" }
        : handled === "answered"
        ? { label: "Answered", tone: "neutral" }
        : undefined,
    action: {
      label: forSeller
        ? todo
          ? aftersale
            ? "Answer in Selling"
            : "Fulfil in Selling"
          : "Open Selling"
        : "See order",
      href: marketNoticeLink(subject, msg),
    },
    // Kept from the old view: the marketplace e2e tests find notices by it.
    testid: `market-notice-${subject}`,
  };
}

/** One row per known message, newest first. Unknown kinds are skipped. */
export function buildFeed(messages: InboxMessage[], status: FeedStatus = {}): FeedItem[] {
  const items: FeedItem[] = [];
  for (const m of messages) {
    const subject = m?.content?.subject;
    if (!subject) continue;
    const item =
      subject === MarketSubject.SELLER_REQUEST || subject === MarketSubject.SELLER_DECISION
        ? sellerItem(m)
        : isMarketSubject(subject)
        ? marketItem(m, status)
        : contributionItem(m, status);
    if (item && !Number.isNaN(item.at.getTime())) items.push(item);
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime() || b.id - a.id);
}

export function matchesFilter(item: FeedItem, filter: FeedFilter): boolean {
  if (filter === "all") return true;
  if (filter === "todo") return item.todo;
  return item.category === filter;
}

function dayGroup(at: Date, now: Date): Exclude<FeedGroup, "todo"> {
  if (dayjs(at).isSame(now, "day")) return "today";
  if (dayjs(now).diff(at, "day", true) < 7) return "week";
  return "earlier";
}

/**
 * Sections in display order, empty ones dropped. In "all", rows to do come
 * first in their own section, the rest by day; any other filter is by day.
 */
export function groupFeed(
  items: FeedItem[],
  filter: FeedFilter,
  now: Date = new Date()
): Array<{ group: FeedGroup; items: FeedItem[] }> {
  const order: FeedGroup[] = ["todo", "today", "week", "earlier"];
  const groups: Record<FeedGroup, FeedItem[]> = { todo: [], today: [], week: [], earlier: [] };
  for (const item of items) {
    if (!matchesFilter(item, filter)) continue;
    if (filter === "all" && item.todo) groups.todo.push(item);
    else groups[dayGroup(item.at, now)].push(item);
  }
  return order.filter(g => groups[g].length).map(group => ({ group, items: groups[group] }));
}

export function feedCounts(items: FeedItem[]): Record<FeedFilter, number> & { unread: number } {
  return {
    all: items.length,
    todo: items.filter(i => i.todo).length,
    marketplace: items.filter(i => i.category === "marketplace").length,
    contributions: items.filter(i => i.category === "contributions").length,
    unread: items.filter(i => i.unread).length,
  };
}

/** Ids of projects whose name the messages lack (or carry as their id). */
export function missingNameIds(messages: InboxMessage[]): string[] {
  const ids = new Set<string>();
  for (const m of messages) {
    const subject = m?.content?.subject;
    const p = m?.content?.message || {};
    if (subject === MessageSubject.ADDED_AS_CONTRIBUTOR) {
      const id = str(p.resourceID);
      if (id && nameMissing(p.resourceName, id)) ids.add(id);
    } else if (subject && !isMarketSubject(subject)) {
      const id = str(p.originalResourceID);
      if (id && nameMissing(p.originalResourceName, id)) ids.add(id);
    }
  }
  return Array.from(ids);
}

/** Proposal ids the feed needs a status for. */
export function pendingProposalIds(messages: InboxMessage[]): string[] {
  const ids = new Set<string>();
  for (const m of messages) {
    if (m?.content?.subject === MessageSubject.CONTRIBUTION_REQUEST) {
      const id = (m.content.message as ProposalNotification | undefined)?.proposalID;
      if (typeof id === "string" && id) ids.add(id);
    }
  }
  return Array.from(ids);
}

/** Whether the feed needs the receiver's sales (they got seller notices). */
export function needsSales(messages: InboxMessage[]): boolean {
  return messages.some(
    m =>
      isMarketSubject(m?.content?.subject) &&
      toSeller(m.content.subject as MarketSubject, (m.content.message || {}) as MarketNoticeMessage)
  );
}
