// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The seller's stock of one listing: how many units are on sale, paid for and
// waiting to be handed over, and handed over. − / + (or a typed number) and
// Save sets how many are on sale now, signed with the seller's key: adding
// units restocks, fewer withdraws unsold ones. Paid units are never touched.
// What can be on sale is bounded by what the seller holds in Interfacer.
// A service sold on its own has no units held: the seller opens bookings.

import { useEffect, useState } from "react";
import { useTranslation } from "next-i18next";
import type { MarketClient } from "lib/market/client";
import type { ListingBinding } from "lib/market/types";
import { maxOnSale, unitCount } from "lib/market/format";
import UnitStepper, { MAX_UNITS } from "./UnitStepper";
import { secondaryButton } from "./ui";

export type Units = { available: number; reserved: number; sold: number };

// Medusa's refusals of a stock change, in the seller's words.
export function stockRefusal(
  reason: string,
  t: (k: string, o?: Record<string, unknown>) => string,
  service = false
): string {
  const [code, detail = ""] = reason.split(/:\s*/, 2);
  if (service) {
    if (code === "catalog_owner_required") return t("You are no longer responsible for this service in Interfacer.");
    if (code === "listing_resource_unavailable") return t("This service is no longer available in Interfacer.");
    if (code === "checkout_setup_required") return t("Put this service on sale first.");
  }
  if (code === "stock_exceeds_onhand") {
    const most = /at most (\d+)/.exec(detail)?.[1];
    return most
      ? t("You can put at most {{count}} on sale: what you hold in Interfacer, less what buyers are waiting for.", {
          count: Number(most),
        })
      : t("You hold fewer units in Interfacer than that.");
  }
  if (code === "catalog_owner_required") return t("You no longer hold this product in Interfacer.");
  if (code === "listing_resource_unavailable") return t("This product is no longer available in Interfacer.");
  if (code === "checkout_setup_required") return t("Put this product on sale first.");
  return t("Refused: {{reason}}", { reason });
}

export default function StockEditor({
  market,
  listing,
  units,
  onhand,
  service = false,
  onDone,
}: {
  market: MarketClient;
  listing: ListingBinding;
  units: Units;
  onhand?: number;
  // A service sold on its own: bookings, not units held.
  service?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation("common");
  const max = Math.min(MAX_UNITS, maxOnSale(onhand, units.reserved) ?? MAX_UNITS);
  const [value, setValue] = useState(String(units.available));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => setValue(String(units.available)), [units.available]);
  const n = unitCount(value, 0, max);
  const changed = n !== null && n !== units.available;

  const save = async (target: number) => {
    setBusy(true);
    setMessage(null);
    const res = await market.setStock(listing.id, target);
    setBusy(false);
    if (!res.ok) return setMessage(stockRefusal(res.reason, t, service));
    setValue(String(res.data.available));
    setMessage(
      res.data.available === 0 ? t("Withdrawn from sale.") : t("{{count}} on sale.", { count: res.data.available })
    );
    onDone();
  };

  return (
    <div className="flex flex-col gap-2.5" data-testid="market-stock" data-listing={listing.id}>
      <dl className="m-0 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
        {[
          ["available", service ? t("Bookings open") : t("On sale"), units.available],
          ["reserved", service ? t("Paid, to deliver") : t("Paid, to hand over"), units.reserved],
          ["sold", service ? t("Delivered") : t("Handed over"), units.sold],
        ].map(([key, label, count]) => (
          <div key={key} className="flex gap-1.5 items-baseline">
            <dt className="text-ifr-text-secondary">{label}</dt>
            <dd className="m-0 font-semibold" data-testid={`market-stock-${key}`}>
              {count}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-end gap-2.5">
        <UnitStepper
          label={service ? t("Bookings open") : t("Units on sale")}
          value={value}
          onChange={setValue}
          max={max}
          disabled={busy}
          testid="market-stock-units"
        />
        <button
          type="button"
          className={secondaryButton + " h-10"}
          disabled={busy || !changed}
          onClick={() => n !== null && save(n)}
          data-testid="market-stock-save"
        >
          {busy ? t("Signing…") : service ? t("Update bookings") : t("Update stock")}
        </button>
        {units.available > 0 ? (
          <button
            type="button"
            className="h-10 px-1 bg-transparent text-[13px] font-semibold underline disabled:opacity-60"
            disabled={busy}
            onClick={() => save(0)}
            data-testid="market-stock-withdraw"
          >
            {t("Withdraw all")}
          </button>
        ) : null}
      </div>
      <p className="m-0 text-[12px] text-ifr-text-secondary">
        {service
          ? t("Bookings buyers have paid for stay theirs, whatever you set here.")
          : onhand !== undefined
          ? t("You hold {{onhand}} in Interfacer: up to {{count}} can be on sale.", {
              onhand: Math.floor(onhand),
              count: max,
            })
          : t("Units buyers have paid for stay theirs, whatever you set here.")}
      </p>
      {n === null ? (
        <p className="m-0 text-[13px]" style={{ color: "#c2410c" }} role="status">
          {t("Enter a whole number from 0 to {{count}}.", { count: max })}
        </p>
      ) : null}
      {message ? (
        <p className="m-0 text-[13px]" role="status" data-testid="market-stock-message">
          {message}
        </p>
      ) : null}
    </div>
  );
}
