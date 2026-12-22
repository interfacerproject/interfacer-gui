// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Pure presentation helpers for the marketplace: money, fabrication terms, the
// fit between a design's requirements and a maker's capabilities, and where an
// order stands. No React, no i18n: callers translate the labels they render.

import type {
  Capabilities,
  ListingBinding,
  OfferKind,
  Order,
  OrderItem,
  Receipt,
  Requirements,
  SellerDashboard,
  SellerOrder,
} from "./types";

export function eur(amount: number): string {
  return "€" + amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Medusa store amounts are major units (EUR), quotes are integer cents.
export function eurCents(cents: number): string {
  return eur(cents / 100);
}

const PROCESSES: Record<string, string> = {
  fdm_3d_print: "FDM 3D printing",
  sla_3d_print: "Resin 3D printing",
  sls_3d_print: "SLS 3D printing",
  laser_cutting: "Laser cutting",
  cnc_milling: "CNC milling",
  cnc_routing: "CNC routing",
};

export function processLabel(id: string): string {
  return PROCESSES[id] ?? id.replace(/_/g, " ");
}

// Short code for chips ("FDM", "LASER"): the first word of the process id.
export function processCode(id: string): string {
  return id.split("_")[0].toUpperCase();
}

export function dims(d: { x: number; y: number; z: number }): string {
  return `${d.x} × ${d.y} × ${d.z} mm`;
}

export function tolerance(mm: number): string {
  return `± ${mm} mm`;
}

export type FitCheck = { key: "process" | "material" | "size" | "tolerance"; label: string; ok: boolean };

// What the buyer sees on each maker: every requirement, met or not.
export function fitChecks(req: Requirements, cap: Capabilities): FitCheck[] {
  return [
    {
      key: "process",
      label: req.process.map(processCode).join(" + "),
      ok: req.process.every(p => cap.processes.includes(p)),
    },
    {
      key: "material",
      label: req.materials.join(" + "),
      ok: req.materials.every(m => cap.materials.includes(m)),
    },
    {
      key: "size",
      label: dims(cap.build_volume_mm),
      ok: (["x", "y", "z"] as const).every(a => req.max_dimensions_mm[a] <= cap.build_volume_mm[a]),
    },
    { key: "tolerance", label: tolerance(cap.min_tolerance_mm), ok: cap.min_tolerance_mm <= req.tolerance_mm },
  ];
}

export type Rejection =
  | { kind: "process"; detail: string }
  | { kind: "material"; detail: string }
  | { kind: "size"; detail: string }
  | { kind: "tolerance"; detail: string }
  | { kind: "unavailable"; detail: string };

// Medusa joins reasons with "; " (see matching.ts rejectionReasons and the live
// catalog exclusions). Unknown reasons stay visible as "unavailable".
export function parseRejection(reason: string): Rejection[] {
  return reason
    .split(";")
    .map(r => r.trim())
    .filter(Boolean)
    .map((r): Rejection => {
      let m = /^wrong_process: missing (.+)$/.exec(r);
      if (m) return { kind: "process", detail: processLabel(m[1]) };
      m = /^missing_material: (.+)$/.exec(r);
      if (m) return { kind: "material", detail: m[1] };
      m = /^too_big: (\w) requires ([\d.]+)mm > ([\d.]+)mm$/.exec(r);
      if (m) return { kind: "size", detail: `${m[2]} mm > ${m[3]} mm` };
      m = /^tolerance: service ([\d.]+)mm > required ([\d.]+)mm$/.exec(r);
      if (m) return { kind: "tolerance", detail: `± ${m[1]} > ± ${m[2]} mm` };
      return { kind: "unavailable", detail: r };
    });
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

export type OrderKind = "build" | "stock";

export interface BuildReference {
  design_id: string;
  service_id: string;
  service_provider_person_id: string;
  quote_id: string;
  quantity: number;
}

export function orderLine(order: Order): OrderItem | undefined {
  return order.items?.[0];
}

export function orderKind(order: Order): OrderKind {
  return orderLine(order)?.metadata?.interfacer_build ? "build" : "stock";
}

// When the buyer's card is charged: a build or a booked service with the order,
// a product when the seller delivers it (until then the amount is reserved).
export function chargedWhen(kind: OrderKind, offer?: OfferKind): "order" | "delivery" {
  return kind === "build" || offer === "service" ? "order" : "delivery";
}

// A service sold on its own: nothing is shipped or changes hands. Its receipt
// says so once it is delivered; before that, the resource it books does.
export function isServiceOrder(
  order: Order,
  receipt: Receipt | null | undefined,
  resourceSpec?: string,
  serviceSpec?: string
): boolean {
  if (orderKind(order) !== "stock") return false;
  return receipt?.action === "deliverService" || (!!resourceSpec && resourceSpec === serviceSpec);
}

// The Zenflows records behind a receipt, each named for its action.
export function receiptIds(receipt: Receipt): Array<[string, string]> {
  const s = receipt.zenflows_sync;
  const ids: Array<[string, string]> = [];
  if (s?.process_id) ids.push(["process", s.process_id]);
  if (s?.creation_event_id) ids.push(["produce", s.creation_event_id]);
  if (receipt.zenflows_event_id)
    ids.push([receipt.action === "deliverService" ? "deliverService" : "transfer", receipt.zenflows_event_id]);
  return ids;
}

export function buildReference(order: Order): BuildReference | null {
  const ref = orderLine(order)?.metadata?.interfacer_build;
  return ref && typeof ref === "object" ? (ref as BuildReference) : null;
}

export function orderResourceId(order: Order): string | null {
  const line = orderLine(order);
  const build = buildReference(order);
  if (build) return build.design_id;
  const id = line?.metadata?.interfacer_resource_id;
  return typeof id === "string" ? id : null;
}

export function orderCaptured(order: Order): boolean {
  return !!order.payment_collections?.some(pc => pc.payments?.some(p => !!p.captured_at));
}

// A number as people type it in a form: "1.50" or "1,50", spaces around.
export function num(value: string | number | null | undefined): number {
  if (typeof value === "number") return value;
  const s = (value ?? "").trim().replace(",", ".");
  return s === "" ? NaN : Number(s);
}

// The fields of a form whose value is not a number of zero or more: a signed
// document must hold real numbers, and the person should know which to fix.
export function badNumbers(values: Record<string, string>): string[] {
  return Object.entries(values)
    .filter(([, v]) => !(Number.isFinite(num(v)) && num(v) >= 0))
    .map(([k]) => k);
}

// What the seller has earned: what was charged, less what went back to buyers.
export function sellerEarned(orders: SellerOrder[]): number {
  return orders.filter(o => o.captured).reduce((sum, o) => sum + (o.total_eur ?? 0) - (o.refunded_eur ?? 0), 0);
}

// A listing is on sale while it has units available. Older servers send no
// stock: there a listing sold one unit, on sale until an order took it (and
// again if that order was cancelled).
export function listingsOnSale(
  dash: Pick<SellerDashboard, "listings" | "orders"> | null | undefined
): ListingBinding[] {
  if (!dash) return [];
  const taken = new Set(dash.orders.filter(o => o.kind === "stock" && o.status !== "canceled").map(o => o.listing_id));
  return dash.listings.filter(l => (l.stock !== undefined ? (l.stock?.available ?? 0) > 0 : !taken.has(l.id)));
}

// The seller's view of one listing: on sale now, paid and waiting to be handed
// over, and handed over (delivered orders, which have left the stock).
export function listingUnits(
  listing: ListingBinding,
  orders: SellerOrder[]
): { available: number; reserved: number; sold: number } {
  const mine = orders.filter(o => o.kind === "stock" && o.listing_id === listing.id && o.status !== "canceled");
  const units = (o: SellerOrder) => o.quantity ?? 1;
  const sold = mine.filter(o => !!o.receipt).reduce((sum, o) => sum + units(o), 0);
  if (listing.stock) return { available: listing.stock.available, reserved: listing.stock.reserved, sold };
  const reserved = mine.filter(o => !o.receipt).reduce((sum, o) => sum + units(o), 0);
  return { available: listing.stock === null || mine.length ? 0 : 1, reserved, sold };
}

// A count of units typed or stepped by a person: a whole number from min to
// max, or null when it is not one (so the form can say what to fix).
export function unitCount(value: string | number, min = 0, max = Infinity): number | null {
  const n = typeof value === "number" ? value : num(value.trim());
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

// The units a seller can still put on sale: what they hold in Interfacer less
// what buyers have paid for and not received yet. Unknown on-hand: no bound.
export function maxOnSale(onhand: number | undefined, reserved: number): number | undefined {
  if (onhand === undefined || !Number.isFinite(onhand)) return undefined;
  return Math.max(0, Math.floor(onhand) - reserved);
}

// Paid from the buyer's side: charged, or (Stripe products) a card authorised
// at checkout and charged at delivery. A released authorisation is not paid.
export function orderPaid(order: Order): boolean {
  return !!order.payment_collections?.some(pc => pc.payments?.some(p => !!p.captured_at || !p.canceled_at));
}

// What was ordered, with how many when it is more than one: the units of a
// product, the pieces of a build.
export function orderTitle(order: Order, title: string): string {
  const build = buildReference(order);
  const count = build ? build.quantity : orderLine(order)?.quantity ?? 1;
  return build || count > 1 ? `${count} × ${title}` : title;
}

// What the buyer paid, in euro. Not order.total: Medusa takes every refund off
// it, and the payment keeps what was charged. A released authorization (declined
// or cancelled before capture) paid nothing. Null: unknown.
export function orderPaidEur(order: Order): number | null {
  const payments = order.payment_collections?.flatMap(pc => pc.payments ?? []) ?? [];
  if (!payments.length || payments.some(p => p.amount == null)) return order.total ?? null;
  return payments.filter(p => p.captured_at || !p.canceled_at).reduce((sum, p) => sum + Number(p.amount), 0);
}

// placed → paid → made (handed over; the Interfacer record may still be
// syncing) → recorded (the handover is on the ledger, or local-only); or canceled.
export type OrderStage = "placed" | "paid" | "made" | "recorded" | "canceled";

export function orderStage(order: Order, receipt: Receipt | null | undefined): OrderStage {
  if (order.status === "canceled") return "canceled";
  if (!orderPaid(order)) return "placed";
  if (!receipt) return "paid";
  if (receipt.zenflows_sync && receipt.zenflows_sync.status !== "done") return "made";
  return "recorded";
}

// The step still to come on the order's trace: the handover, then its Interfacer
// record. A cancelled order has none.
export function orderUpcoming(order: Order, receipt: Receipt | null | undefined): "handover" | "record" | null {
  if (order.status === "canceled") return null;
  if (!receipt) return "handover";
  return receipt.zenflows_sync && receipt.zenflows_sync.status !== "done" ? "record" : null;
}

// Shown on order lists: the order's short human number.
export function orderNumber(order: Order): string {
  return order.display_id != null ? `#${order.display_id}` : order.id.slice(-6).toUpperCase();
}

// The owner's resources with one on-hand count replaced (after adding units).
export function withOnhand<T extends { id: string; onhandQuantity?: { hasNumericalValue: number | string } | null }>(
  list: T[],
  id: string,
  onhand: number
): T[] {
  return list.map(r => (r.id === id ? { ...r, onhandQuantity: { hasNumericalValue: onhand } } : r));
}

// Zenflows' refusals of new units of a product, in the seller's words.
export function addUnitsRefusal(error: unknown, t: (k: string, o?: Record<string, unknown>) => string): string {
  const messages = [
    ...((error as { graphQLErrors?: Array<{ message?: string }> })?.graphQLErrors ?? []).map(e => e.message ?? ""),
    error instanceof Error ? error.message : String(error),
  ];
  const all = messages.join(" ");
  if (/ownership/.test(all)) return t("You no longer hold this product in Interfacer.");
  if (/contained|container/.test(all))
    return t("Units can't be added to a product that contains other resources or is contained in one.");
  return t("Could not add units: {{reason}}", { reason: messages.filter(Boolean)[0] ?? "" });
}

type T = (k: string, o?: Record<string, unknown>) => string;

// A buyer's checkout refused because the seller no longer holds the units in
// Interfacer (#969): Medusa re-reads the seller's on-hand before payment and
// before the order exists. null = not an on-hand refusal.
export function onhandRefusal(reason: string, t: T): string | null {
  const [code, detail = ""] = reason.split(/:\s*/, 2);
  if (code === "stock_exceeds_onhand") {
    const most = /at most (\d+)/.exec(detail)?.[1];
    if (most === "0") return t("The seller no longer has this product. Nothing was charged.");
    return most
      ? t("The seller now has only {{count}} available. Lower the quantity and try again.", { count: Number(most) })
      : t("Fewer units are available now. Lower the quantity and try again.");
  }
  if (code === "catalog_owner_required" || code === "listing_resource_unavailable")
    return t("The seller no longer has this product. Nothing was charged.");
  return null;
}

// Why the seller's "Mark delivered" / "Mark built" was refused, in their words.
// Every one of these is refused before the buyer's payment is captured.
export function milestoneRefusal(reason: string, t: T): string {
  const [code, detail = ""] = reason.split(/:\s*/, 2);
  if (code === "listing_resource_unavailable")
    return t(
      "You no longer hold enough of this product in Interfacer to hand it over. If you still have it, add the units in Start selling; otherwise the buyer can ask to cancel. Nothing was charged."
    );
  if (code === "catalog_owner_required")
    return t("You no longer hold this product in Interfacer, so it can't be handed over. Nothing was charged.");
  if (code === "zenflows_mapping_required")
    return t(
      "This handover can't be recorded in Interfacer ({{detail}}). Nothing was charged; tell the marketplace operator.",
      { detail }
    );
  return reason;
}

// Where a seller's order stands. "done" and "canceled" need nothing more from
// the seller; the others are on their to-do list (Selling, notifications).
export type SaleStep = "canceled" | "awaiting_payment" | "to_fulfil" | "to_sign" | "on_hold" | "done";

export function saleStep(order: SellerOrder): SaleStep {
  if (order.status === "canceled") return "canceled";
  // Stripe products are paid (authorized) at order, charged at delivery.
  if (!(order.paid ?? order.captured)) return "awaiting_payment";
  if (!order.receipt) return "to_fulfil";
  const sync = order.receipt.zenflows_sync;
  if (!sync || sync.status === "done") return "done";
  if (sync.status === "blocked") return "on_hold";
  return "to_sign";
}
