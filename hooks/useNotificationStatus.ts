// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Loads what the notification feed needs to tell "to do" from "handled": the
// status of every proposal behind a contribution request (one Zenflows query),
// the names of projects older messages carry only as ids (one more query) and,
// for sellers, their sales (one marketplace call). Either part may fail;
// the feed then falls back to unread for those rows.

import { useAuth } from "hooks/useAuth";
import { useMarketClient } from "hooks/useMarketClient";
import { marketplaceEnabled } from "lib/market/flag";
import type { FeedStatus, InboxMessage } from "lib/notifications/feed";
import { missingNameIds, needsSales, pendingProposalIds } from "lib/notifications/feed";
import useSWR from "swr";

// Enough for every recent message; older ones fall back to unread / "a project".
const MAX_LOOKUPS = 50;

// One query for many ids: p0: proposal(id: $p0) { … } p1: …
export function batchQuery(
  field: "proposal" | "economicResource",
  ids: string[],
  selection: string
): { query: string; variables: Record<string, string> } {
  const variables: Record<string, string> = {};
  ids.forEach((id, i) => (variables[`p${i}`] = id));
  const params = ids.map((_, i) => `$p${i}: ID!`).join(", ");
  const fields = ids.map((_, i) => `p${i}: ${field}(id: $p${i}) { ${selection} }`).join(" ");
  return { query: `query(${params}) { ${fields} }`, variables };
}

export default function useNotificationStatus(messages: InboxMessage[]): FeedStatus {
  const { client, user } = useAuth();
  const market = useMarketClient();
  const ids = pendingProposalIds(messages).slice(0, MAX_LOOKUPS);
  const nameIds = missingNameIds(messages).slice(0, MAX_LOOKUPS);
  const wantSales = marketplaceEnabled && needsSales(messages);

  const { data: proposals } = useSWR(
    client && user?.ulid && ids.length ? ["notification-proposals", user.ulid, ids.join(",")] : null,
    async () => {
      const { query, variables } = batchQuery("proposal", ids, "id status");
      // A deleted proposal errors only its own field; keep the others.
      const res = await client!.graphql.request<Record<string, { id: string; status: string } | null>>(
        query,
        variables
      );
      const out: Record<string, string> = {};
      for (const p of Object.values(res.data ?? {})) if (p?.id && p.status) out[p.id] = p.status;
      return out;
    },
    { revalidateOnFocus: true }
  );

  const { data: names } = useSWR(
    client && user?.ulid && nameIds.length ? ["notification-names", user.ulid, nameIds.join(",")] : null,
    async () => {
      const { query, variables } = batchQuery("economicResource", nameIds, "id name");
      const res = await client!.graphql.request<Record<string, { id: string; name: string } | null>>(query, variables);
      const out: Record<string, string> = {};
      for (const r of Object.values(res.data ?? {})) if (r?.id && r.name) out[r.id] = r.name;
      return out;
    },
    // Names don't change often; no need to refetch on focus.
    { revalidateOnFocus: false }
  );

  const { data: sales } = useSWR(
    user?.ulid && wantSales ? ["notification-sales", user.ulid] : null,
    async () => {
      const res = await market.sellerDashboard();
      if (!res.ok) throw new Error(res.reason);
      const orders = Object.fromEntries(res.data.orders.map(o => [o.id, o]));
      const requested = new Set<string>();
      for (const c of res.data.cases ?? []) if (c.status === "requested") requested.add(c.order_id);
      for (const o of res.data.orders) if (o.open_case?.status === "requested") requested.add(o.id);
      return { orders, requested };
    },
    { revalidateOnFocus: true }
  );

  return { proposals, sales, names };
}
