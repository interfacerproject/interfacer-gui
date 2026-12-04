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
import { eur, eurCents, saleStep } from "../market/format";
import { isMarketSubject, MarketNoticeMessage, MarketSubject, marketNoticeLink, toSeller } from "../market/notify";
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
  /** The receiver's sales, when they sell: orders by id, and the ids of orders with a request awaiting an answer. */
  sales?: { orders: Record<string, SellerOrder>; requested: Set<string> };
}

export interface FeedItem {
  id: number;
  unread: boolean;
  todo: boolean;
  at: Date;
  category: FeedCategory;
  subject: string;
  actorId: string;
  actorName: string;
  /** i18n key: what the actor did, between the actor and the object. */
  verb: string;
  /** Empty name: the row shows "a project". */
  object: { name: string; href?: string };
  /** Amount, already formatted. */
  amount?: string;
  /** Text the actor wrote (contribution requests), Markdown. */
  quote?: string;
  /** i18n key of a short outcome, e.g. "Accepted" on a decided request. */
  outcome?: string;
  action: { label: string; href: string };
  testid: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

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
    // Older notices carried the project id as its name: show none (the row says "a project").
    const name = p.resourceName && p.resourceName !== id ? p.resourceName : "";
    return {
      ...base,
      todo: false,
      actorName: str(p.projectOwnerName) || str(p.ownerName),
      verb: "added you as a contributor to",
      object: { name, href: id ? `/project/${id}` : undefined },
      action: { label: "Open the project", href: id ? `/project/${id}` : "/" },
    };
  }
  const p = (m.content.message || {}) as ProposalNotification;
  const objectId = str(p.originalResourceID);
  const object = { name: str(p.originalResourceName) || objectId, href: objectId ? `/project/${objectId}` : undefined };
  switch (subject) {
    case MessageSubject.CONTRIBUTION_REQUEST: {
      const state = status.proposals?.[p.proposalID];
      const todo = state === undefined ? !m.read : state === "PENDING";
      return {
        ...base,
        todo,
        actorName: str(p.proposerName),
        verb: "wants to contribute to",
        object,
        quote: str(p.text) || undefined,
        outcome: state === "ACCEPTED" ? "Accepted" : state === "REFUSED" ? "Rejected" : undefined,
        action: { label: todo ? "Decide" : "Open the proposal", href: `/proposal/${p.proposalID}` },
      };
    }
    case MessageSubject.CONTRIBUTION_ACCEPTED:
    case MessageSubject.CONTRIBUTION_REJECTED: {
      const accepted = subject === MessageSubject.CONTRIBUTION_ACCEPTED;
      return {
        ...base,
        todo: false,
        actorName: str(p.ownerName) || str(p.proposerName),
        verb: accepted ? "accepted your contribution" : "declined your contribution",
        object,
        action: { label: "Open the proposal", href: `/proposal/${p.proposalID}` },
      };
    }
    case MessageSubject.PROJECT_CITED:
      // proposalID is the id of the project that included the receiver's one.
      return {
        ...base,
        todo: false,
        actorName: str(p.proposerName),
        verb: "included your project",
        object,
        action: { label: "See where", href: p.proposalID ? `/project/${p.proposalID}` : object.href || "/" },
      };
  }
  return null;
}

function marketVerb(subject: MarketSubject, msg: MarketNoticeMessage): string {
  if (subject === MarketSubject.AFTERSALE) {
    return {
      requested: msg.caseKind === "return" ? "asks to return" : "asks to cancel the order of",
      withdrawn: "withdrew their request on",
      accepted: msg.caseKind === "return" ? "accepted your return of" : "cancelled your order of",
      rejected: "declined your request on",
      refunded: "refunded you for",
    }[msg.event ?? "requested"];
  }
  if (subject === MarketSubject.NEW_ORDER) return msg.kind === "build" ? "ordered a build of" : "bought";
  return msg.kind === "build" ? "built your order of" : "delivered your order of";
}

function marketItem(m: InboxMessage, status: FeedStatus): FeedItem {
  const subject = m.content.subject as MarketSubject;
  const msg = (m.content.message || {}) as MarketNoticeMessage;
  const aftersale = subject === MarketSubject.AFTERSALE;
  const newOrder = subject === MarketSubject.NEW_ORDER;
  const forSeller = toSeller(subject, msg);
  let todo = false;
  if (newOrder || (aftersale && msg.event === "requested")) {
    if (!status.sales) todo = !m.read;
    else if (newOrder) {
      const order = status.sales.orders[msg.orderId];
      todo = !!order && !["done", "canceled"].includes(saleStep(order));
    } else todo = status.sales.requested.has(msg.orderId);
  }
  const amount =
    aftersale && typeof msg.amountCents === "number"
      ? eurCents(msg.amountCents)
      : newOrder && typeof msg.totalEur === "number"
      ? eur(msg.totalEur)
      : undefined;
  return {
    id: m.id,
    unread: !m.read,
    todo,
    at: new Date(m.content.data),
    category: "marketplace",
    subject,
    actorId: m.sender,
    actorName: str(aftersale ? msg.actorName : newOrder ? msg.buyerName : msg.sellerName),
    verb: marketVerb(subject, msg),
    object: { name: str(msg.itemName) },
    amount,
    action: {
      label: forSeller ? (todo ? "Go to Selling" : "Open Selling") : "See your order",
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
    const item = isMarketSubject(subject) ? marketItem(m, status) : contributionItem(m, status);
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
