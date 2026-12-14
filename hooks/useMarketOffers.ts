// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// What the marketplace has on sale, for the catalog: products with stock left
// and designs a maker has listed a build for. Public reads only (no wallet),
// shared by the catalog pages and kept for a minute so moving between
// Products and Designs does not reload it.

import { useEffect, useState } from "react";
import { createMarketClient } from "../lib/market/client";
import { marketplaceEnabled } from "../lib/market/flag";
import { DesignOffer, ProductOffer, designOffers, productOffers } from "../lib/market/sale";

export type MarketOffersStatus = "off" | "loading" | "ready" | "error";

export interface MarketOffers {
  status: MarketOffersStatus;
  products: Record<string, ProductOffer>;
  designs: Record<string, DesignOffer>;
  error?: string;
}

const EMPTY = { products: {}, designs: {} };
const TTL_MS = 60_000;

let cached: { at: number; promise: Promise<MarketOffers> } | null = null;

async function load(): Promise<MarketOffers> {
  const client = createMarketClient({});
  const scene = await client.browse();
  if (!scene.ok) return { status: "error", ...EMPTY, error: scene.reason };
  const [products, listings] = await Promise.all([client.catalog(), client.buildListings()]);
  if (!products.ok) return { status: "error", ...EMPTY, error: products.reason };
  return {
    status: "ready",
    products: productOffers(products.data),
    designs: listings.ok ? designOffers(listings.data) : {},
  };
}

function offers(): Promise<MarketOffers> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    const promise = load().catch(e => ({ status: "error" as const, ...EMPTY, error: String(e?.message ?? e) }));
    cached = { at: Date.now(), promise };
    // A failed load is not kept: the next page asks again.
    promise.then(r => {
      if (r.status === "error" && cached?.promise === promise) cached = null;
    });
  }
  return cached.promise;
}

export function useMarketOffers(): MarketOffers {
  const [state, setState] = useState<MarketOffers>(() => ({
    status: marketplaceEnabled ? "loading" : "off",
    ...EMPTY,
  }));
  useEffect(() => {
    if (!marketplaceEnabled) return;
    let alive = true;
    offers().then(r => alive && setState(r));
    return () => {
      alive = false;
    };
  }, []);
  return state;
}
