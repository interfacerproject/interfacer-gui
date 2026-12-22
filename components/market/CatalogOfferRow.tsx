// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The marketplace line on a catalog card: what a buyer pays and whether they
// can order it now. Products show the listed price and stock; designs show the
// cheapest build and how many makers offer one.

import { eur } from "lib/market/format";
import type { DesignOffer, ProductOffer } from "lib/market/sale";
import { useTranslation } from "next-i18next";

type Props =
  | { kind: "product"; resourceId: string; offer: ProductOffer }
  | { kind: "design"; resourceId: string; offer: DesignOffer };

export default function CatalogOfferRow(props: Props) {
  const { t } = useTranslation("common");
  const amount = props.kind === "product" ? props.offer.amount : props.offer.from;
  const status =
    props.kind === "product"
      ? t("{{count}} available", { count: props.offer.stock })
      : t("{{count}} makers", { count: props.offer.makers });

  return (
    <div
      className="border-t border-ifr pt-2 flex items-baseline justify-between gap-2"
      style={{ fontFamily: "var(--ifr-font-body)" }}
      data-testid="catalog-offer"
      data-kind={props.kind}
      data-resource={props.resourceId}
    >
      <span
        className="text-ifr-text-primary"
        style={{
          fontFamily: "var(--ifr-font-heading)",
          fontSize: "var(--ifr-fs-lg)",
          fontWeight: "var(--ifr-fw-bold)",
        }}
      >
        {amount == null
          ? t("On sale")
          : props.kind === "design"
          ? t("From {{price}}", { defaultValue: "From {{price}}", price: eur(amount) })
          : eur(amount)}
      </span>
      <span
        className="flex items-center gap-1.5 shrink-0"
        style={{ fontSize: "var(--ifr-fs-sm)", color: "#036a53" }}
        data-testid="catalog-offer-status"
      >
        <span className="inline-block rounded-full" style={{ width: "8px", height: "8px", background: "#036a53" }} />
        {status}
      </span>
    </div>
  );
}
