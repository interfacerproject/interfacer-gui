// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Marketplace notifications through the Interfacer inbox. The person who acts
// sends them, signed with their own key (the inbox binds sender = signer):
// the buyer tells the seller about a new order, the seller tells the buyer the
// order was built or delivered; after the sale, each side tells the other
// about a cancellation/return request, the answer and the refund.
// Someone who asks to sell tells the administrators, who tell them the answer.
// Best-effort: a notice never blocks a sale.

import type { OfferKind } from "./types";

export enum MarketSubject {
  NEW_ORDER = "marketNewOrder",
  ORDER_FULFILLED = "marketOrderFulfilled",
  AFTERSALE = "marketAfterSale",
  SELLER_REQUEST = "marketSellerRequest",
  SELLER_DECISION = "marketSellerDecision",
}

export type AfterSaleEvent = "requested" | "accepted" | "rejected" | "withdrawn" | "refunded";

export const MARKET_SUBJECTS: readonly string[] = Object.values(MarketSubject);

export function isMarketSubject(subject: string | undefined | null): subject is MarketSubject {
  return !!subject && MARKET_SUBJECTS.includes(subject);
}

export interface MarketNoticeMessage {
  kind: "stock" | "build";
  // stock: a service sold on its own (booked, delivered) or a product's units.
  offer?: OfferKind;
  orderId: string;
  itemId: string;
  itemName: string;
  // NEW_ORDER: who bought and for how much. ORDER_FULFILLED: who sold.
  buyerName?: string;
  totalEur?: number;
  sellerName?: string;
  // AFTERSALE: what happened, on which kind of request, who did it, how much.
  event?: AfterSaleEvent;
  caseKind?: "cancellation" | "return" | "refund";
  actorName?: string;
  amountCents?: number;
}

// SELLER_REQUEST: who asks to sell. SELLER_DECISION: the administrator's answer.
export interface SellerNoticeMessage {
  actorName: string;
  approved?: boolean;
  reason?: string;
}

export interface MarketNotice {
  subject: MarketSubject;
  receivers: string[];
  message: MarketNoticeMessage | SellerNoticeMessage;
}

// A notice about an order, as opposed to one about who may sell.
type OrderNotice = MarketNotice & { message: MarketNoticeMessage };

export function newOrderNotice(o: {
  kind: "stock" | "build";
  orderId: string;
  itemId: string;
  itemName: string;
  buyerName: string;
  totalEur: number;
  sellerId: string;
  offer?: OfferKind;
}): OrderNotice {
  return {
    subject: MarketSubject.NEW_ORDER,
    receivers: o.sellerId ? [o.sellerId] : [],
    message: {
      kind: o.kind,
      orderId: o.orderId,
      itemId: o.itemId,
      itemName: o.itemName,
      buyerName: o.buyerName,
      totalEur: o.totalEur,
      ...(o.offer ? { offer: o.offer } : {}),
    },
  };
}

export function fulfilledNotice(o: {
  kind: "stock" | "build";
  orderId: string;
  itemId: string;
  itemName: string;
  sellerName: string;
  buyerId: string;
  offer?: OfferKind;
}): OrderNotice {
  return {
    subject: MarketSubject.ORDER_FULFILLED,
    receivers: o.buyerId ? [o.buyerId] : [],
    message: {
      kind: o.kind,
      orderId: o.orderId,
      itemId: o.itemId,
      itemName: o.itemName,
      sellerName: o.sellerName,
      ...(o.offer ? { offer: o.offer } : {}),
    },
  };
}

// A request or withdrawal goes to the seller; an answer or a refund to the buyer.
export function aftersaleNotice(o: {
  event: AfterSaleEvent;
  caseKind: "cancellation" | "return" | "refund";
  kind: "stock" | "build";
  orderId: string;
  itemId: string;
  itemName: string;
  actorName: string;
  amountCents?: number;
  receiverId: string;
}): OrderNotice {
  return {
    subject: MarketSubject.AFTERSALE,
    receivers: o.receiverId ? [o.receiverId] : [],
    message: {
      kind: o.kind,
      orderId: o.orderId,
      itemId: o.itemId,
      itemName: o.itemName,
      event: o.event,
      caseKind: o.caseKind,
      actorName: o.actorName,
      ...(typeof o.amountCents === "number" ? { amountCents: o.amountCents } : {}),
    },
  };
}

export function sellerRequestNotice(o: { actorName: string; admins: string[] }): MarketNotice {
  return { subject: MarketSubject.SELLER_REQUEST, receivers: o.admins, message: { actorName: o.actorName } };
}

export function sellerDecisionNotice(o: {
  actorName: string;
  personId: string;
  approved: boolean;
  reason?: string;
}): MarketNotice {
  return {
    subject: MarketSubject.SELLER_DECISION,
    receivers: [o.personId],
    message: { actorName: o.actorName, approved: o.approved, ...(o.reason ? { reason: o.reason } : {}) },
  };
}

export function toSeller(subject: MarketSubject, message: MarketNoticeMessage): boolean {
  return (
    subject === MarketSubject.NEW_ORDER ||
    (subject === MarketSubject.AFTERSALE && (message.event === "requested" || message.event === "withdrawn"))
  );
}

export function marketNoticeLink(subject: MarketSubject, message: MarketNoticeMessage): string {
  return toSeller(subject, message) ? "/market/selling" : `/market/orders/${encodeURIComponent(message.orderId)}`;
}

type Send = (message: MarketNotice["message"], receivers: string[], subject: MarketSubject) => Promise<unknown>;

// Returns whether the notice was handed to the inbox. Skips empty receivers and
// the sender themselves; swallows inbox errors.
export async function sendMarketNotice(
  send: Send,
  notice: MarketNotice,
  senderId: string | undefined
): Promise<boolean> {
  const receivers = notice.receivers.filter(r => !!r && r !== senderId);
  if (receivers.length === 0) return false;
  try {
    await send(notice.message, receivers, notice.subject);
    return true;
  } catch {
    return false;
  }
}
