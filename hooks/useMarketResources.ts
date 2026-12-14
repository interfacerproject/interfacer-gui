// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The Zenflows side of marketplace cards: name, owner and images of the
// resources behind listings and catalog entries, in one query.

import { useMemo } from "react";
import { useQuery } from "lib/apollo-compat";
import findProjectImages from "lib/findProjectImages";
import { displayNote } from "lib/market/note";

const MARKET_RESOURCES = `query MarketResources($ids: [ID!], $first: Int) {
  economicResources(first: $first, filter: { id: $ids }) {
    edges { node {
      id name note metadata
      images { hash name mimeType bin }
      primaryAccountable { id name }
      conformsTo { id }
      currentLocation { name }
      onhandQuantity { hasNumericalValue }
    } }
  }
}`;

export interface MarketResource {
  id: string;
  name: string;
  note?: string | null;
  owner?: { id: string; name: string } | null;
  location?: string | null;
  image?: string | null;
  onhand?: number; // Zenflows on-hand quantity
  specId?: string; // the ResourceSpecification it conforms to (product, service, design)
}

export function useMarketResources(ids: string[]): {
  resources: Record<string, MarketResource>;
  loading: boolean;
  // Re-read on-hand after a delivery, a stock change or new units: the query
  // is cached by its ids, which a milestone doesn't change (#972).
  refetch: () => Promise<unknown>;
} {
  const unique = useMemo(() => Array.from(new Set(ids)).sort(), [ids]);
  const { data, loading, refetch } = useQuery<any>(MARKET_RESOURCES, {
    variables: { ids: unique, first: Math.max(unique.length, 1) },
    skip: unique.length === 0,
  });
  const resources = useMemo(() => {
    const out: Record<string, MarketResource> = {};
    for (const edge of data?.economicResources?.edges ?? []) {
      const node = edge.node;
      out[node.id] = {
        id: node.id,
        name: node.name,
        note: displayNote(node.note),
        owner: node.primaryAccountable ?? null,
        location: node.currentLocation?.name ?? null,
        ...(node.conformsTo?.id ? { specId: node.conformsTo.id } : {}),
        image: findProjectImages(node)[0] ?? null,
        ...(node.onhandQuantity ? { onhand: Number(node.onhandQuantity.hasNumericalValue) } : {}),
      };
    }
    return out;
  }, [data]);
  return {
    resources,
    loading: unique.length > 0 && loading,
    refetch: () => (unique.length ? refetch() : Promise.resolve()),
  };
}
