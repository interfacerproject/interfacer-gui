// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The catalog's "on sale" facet. What is on sale lives in the marketplace
// (Medusa), the catalog itself in Zenflows: the marketplace says which
// resource ids are on sale, and the catalog query narrows to them (`id`) or
// leaves them out (`notId`), so pagination and counts stay server-side.

import type { BuildListing, StoreProduct } from "./types";

export type SaleMode = "all" | "on" | "off";

/** The URL query key of the facet: `?sale=on` / `?sale=off`, absent = all. */
export const SALE_QUERY_KEY = "sale";

/** Zenflows accepts at most this many ids in one id list filter. */
export const ID_FILTER_MAX = 128;

export function saleModeOf(value: string | string[] | undefined): SaleMode {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "on" || v === "off" ? v : "all";
}

/** A product resource a buyer can order right now. */
export interface ProductOffer {
  resourceId: string;
  amount: number | null; // EUR, the cheapest listing's price
  stock: number;
}

/** A design at least one maker has listed a build for. */
export interface DesignOffer {
  designId: string;
  from: number | null; // EUR, the cheapest known build total
  makers: number;
}

// A listed product is on sale while it has stock left: a sold-out listing
// cannot be bought (the buy panel offers 0 units), so it is "not on sale".
export function productOffers(products: StoreProduct[]): Record<string, ProductOffer> {
  const offers: Record<string, ProductOffer> = {};
  for (const p of products) {
    const resourceId = p.metadata?.interfacer_resource_id;
    const variant = p.variants?.[0];
    const stock = Math.max(0, Math.floor(variant?.inventory_quantity ?? 0));
    if (!resourceId || stock <= 0) continue;
    const amount = variant?.calculated_price?.calculated_amount ?? null;
    const prev = offers[resourceId];
    offers[resourceId] = {
      resourceId,
      stock: (prev?.stock ?? 0) + stock,
      amount: cheapest(prev?.amount ?? null, amount),
    };
  }
  return offers;
}

export function designOffers(listings: BuildListing[]): Record<string, DesignOffer> {
  const offers: Record<string, DesignOffer> = {};
  for (const l of listings) {
    if (!l.active || !l.compatible) continue;
    const prev = offers[l.design_id];
    offers[l.design_id] = {
      designId: l.design_id,
      makers: (prev?.makers ?? 0) + 1,
      from: cheapest(prev?.from ?? null, l.total_eur),
    };
  }
  return offers;
}

function cheapest(a: number | null, b: number | null): number | null {
  if (a == null) return b;
  if (b == null) return a;
  return Math.min(a, b);
}

export interface SaleFilter {
  filter: { id?: string[]; notId?: string[] };
  /** "On sale" with nothing on sale: there is nothing to ask the catalog for. */
  empty: boolean;
}

// Past ID_FILTER_MAX ids the list is cut (Zenflows rejects longer lists), so a
// very large marketplace would show only part of what is on sale in "on" and
// leak the rest into "off". Fine for the pilot; a server-side join is the fix.
export function saleFilter(mode: SaleMode, onSaleIds: string[]): SaleFilter {
  const ids = onSaleIds.slice(0, ID_FILTER_MAX);
  if (mode === "on") return ids.length ? { filter: { id: ids }, empty: false } : { filter: {}, empty: true };
  if (mode === "off" && ids.length) return { filter: { notId: ids }, empty: false };
  return { filter: {}, empty: false };
}
