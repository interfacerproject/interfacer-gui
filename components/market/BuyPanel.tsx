// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Buy block on a product's page, shown when its owner has put units on sale:
// price, how many are available, how many to buy and the way to checkout. A
// seller sees their own sale. A service sold on its own is booked the same
// way: bookings instead of units, performed for the buyer instead of handed over.

import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "next-i18next";
import { useAuth } from "hooks/useAuth";
import type { SceneProduct, StoreProduct } from "lib/market/types";
import { eur, unitCount } from "lib/market/format";
import { heading } from "./ui";
import UnitStepper from "./UnitStepper";

export default function BuyPanel({ listing, product }: { listing: SceneProduct; product: StoreProduct }) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const variant = product.variants?.[0];
  const amount = variant?.calculated_price?.calculated_amount;
  const stock = Math.max(0, Math.floor(variant?.inventory_quantity ?? 0));
  const available = stock > 0;
  const own = !!user && user.ulid === listing.seller_person_id;
  const [units, setUnits] = useState("1");
  const count = unitCount(units, 1, stock);
  const service = listing.offer === "service";

  return (
    <section
      aria-labelledby="market-buy"
      className="px-4 py-4 border-b border-[#c9cccf] flex flex-col gap-3"
      data-testid="market-buy-panel"
    >
      <p className="m-0 uppercase text-[12px] font-semibold tracking-[0.08em] text-ifr-text-secondary" id="market-buy">
        {t("On sale")}
      </p>
      <div className="flex items-baseline gap-2.5">
        <span className="text-[34px] leading-none" style={heading}>
          {amount != null ? eur(amount) : "—"}
        </span>
        <span className="text-[12px] text-ifr-text-secondary">{t("incl. VAT")}</span>
      </div>
      <p className="m-0 text-[13px]" style={{ color: available ? "#00704f" : "var(--ifr-text-secondary)" }}>
        {!available
          ? service
            ? t("Fully booked")
            : t("Sold out")
          : service
          ? t("{{count}} bookings available", { count: stock })
          : stock === 1
          ? t("1 unit available, with its Digital Product Passport")
          : t("{{count}} units available, with their Digital Product Passport", { count: stock })}
      </p>
      {available && !own && stock > 1 ? (
        <UnitStepper
          label={service ? t("Bookings") : t("Quantity")}
          value={units}
          onChange={setUnits}
          min={1}
          max={stock}
          testid="market-buy-units"
        />
      ) : null}
      {own ? (
        <Link href="/market/selling" passHref>
          <a className="inline-flex items-center justify-center h-11 rounded-[6px] border border-ifr-text-primary text-ifr-text-primary font-semibold text-[14px] no-underline">
            {t("You are selling this — manage sales")}
          </a>
        </Link>
      ) : available && variant && count !== null ? (
        <Link
          href={{
            pathname: "/market/checkout",
            query: {
              kind: "stock",
              product: product.id,
              resource: listing.resource_id,
              ...(count > 1 ? { quantity: String(count) } : {}),
            },
          }}
          passHref
        >
          <a
            className="inline-flex items-center justify-center h-12 rounded-[6px] bg-ifr-green text-white font-semibold text-[15px] no-underline hover:bg-ifr-green-hover"
            data-testid="market-buy-stock"
          >
            {count > 1 && amount != null
              ? t(service ? "Book {{count}} · {{total}}" : "Buy {{count}} · {{total}}", {
                  count,
                  total: eur(amount * count),
                })
              : service
              ? t("Book now")
              : t("Buy now")}
          </a>
        </Link>
      ) : available && !own ? (
        <p className="m-0 text-[13px]" style={{ color: "#c2410c" }} role="status">
          {t("Enter a whole number from 1 to {{count}}.", { count: stock })}
        </p>
      ) : null}
      <p className="m-0 text-[12px] leading-[18px] text-ifr-text-secondary">
        {service
          ? t(
              "Paid to the seller when you book, and refunded if the booking is cancelled. Recorded on Interfacer once the service is delivered."
            )
          : t("Paid to the seller and recorded on Interfacer: ownership moves to you on delivery.")}
      </p>
    </section>
  );
}
