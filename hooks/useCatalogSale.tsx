// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Wires the marketplace into a catalog page: the "on sale" facet from the URL
// (?sale=on|off), the catalog filter it turns into, and the price line on the
// cards of what is on sale.

import CatalogOfferRow from "components/market/CatalogOfferRow";
import { useRouter } from "next/router";
import { ReactNode, useMemo } from "react";
import { SALE_QUERY_KEY, SaleMode, saleFilter, saleModeOf } from "../lib/market/sale";
import type { EconomicResource } from "../lib/types";
import { useMarketOffers } from "./useMarketOffers";

export interface CatalogSale {
  /** False when the marketplace is off: the page is the plain catalog. */
  enabled: boolean;
  mode: SaleMode;
  filter: { id?: string[]; notId?: string[] };
  /** "On sale" with nothing on sale: nothing to ask the catalog for. */
  empty: boolean;
  /** The facet can be applied (the offers are known, or not needed). */
  ready: boolean;
  /** How many are on sale overall (null until known). */
  onSaleCount: number | null;
  cardOffer?: (project: EconomicResource) => ReactNode;
}

export function useCatalogSale(kind: "product" | "design"): CatalogSale {
  const router = useRouter();
  const market = useMarketOffers();
  const enabled = market.status !== "off";
  const mode = enabled ? saleModeOf(router.query[SALE_QUERY_KEY]) : "all";
  const offers = kind === "product" ? market.products : market.designs;
  const ids = useMemo(() => Object.keys(offers), [offers]);
  const { filter, empty } = saleFilter(mode, ids);

  const cardOffer = useMemo(() => {
    if (market.status !== "ready") return undefined;
    // A render helper, not a component: it returns the card's offer line or nothing.
    function offerLine(project: EconomicResource): ReactNode {
      if (kind === "product") {
        const offer = market.products[project.id];
        return offer ? <CatalogOfferRow kind="product" resourceId={project.id} offer={offer} /> : null;
      }
      const offer = market.designs[project.id];
      return offer ? <CatalogOfferRow kind="design" resourceId={project.id} offer={offer} /> : null;
    }
    return offerLine;
  }, [market, kind]);

  return {
    enabled,
    mode,
    filter,
    empty,
    // An unreachable marketplace counts as "nothing on sale" rather than
    // holding the catalog back; the filter panel says it is offline.
    ready: mode === "all" || market.status === "ready" || market.status === "error",
    onSaleCount: market.status === "ready" ? ids.length : null,
    cardOffer,
  };
}
