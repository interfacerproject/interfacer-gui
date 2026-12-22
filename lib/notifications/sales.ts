// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The receiver's sales, for the notification feed: which orders are handled and
// which requests still await an answer.

import type { MarketClient } from "../market/client";
import type { FeedStatus } from "./feed";

export async function loadSales(
  market: Pick<MarketClient, "connect" | "sellerDashboard">
): Promise<NonNullable<FeedStatus["sales"]>> {
  // The seller route answers a signed-in session only; no other part of the
  // notifications page opens one.
  const session = await market.connect();
  if (!session.ok) throw new Error(session.reason);
  const res = await market.sellerDashboard();
  if (!res.ok) throw new Error(res.reason);
  const orders = Object.fromEntries(res.data.orders.map(o => [o.id, o]));
  const requested = new Set<string>();
  for (const c of res.data.cases ?? []) if (c.status === "requested") requested.add(c.order_id);
  for (const o of res.data.orders) if (o.open_case?.status === "requested") requested.add(o.id);
  return { orders, requested };
}
