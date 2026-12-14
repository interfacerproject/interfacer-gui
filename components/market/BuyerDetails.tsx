// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// On a seller's order: where to ship it and, for a business buyer, whom to
// invoice (#961). The seller is the merchant of record: they check the VAT
// number (VIES) and issue the invoice; the marketplace only checked its format.

import { useTranslation } from "next-i18next";
import type { BuyerDetails } from "lib/market/types";
import { mono } from "components/market/ui";

const VIES = "https://ec.europa.eu/taxation_customs/vies/";

function Lines({ lines }: { lines: (string | undefined | null)[] }) {
  return (
    <>
      {lines
        .filter(l => l && l.trim())
        .map((l, i) => (
          <span key={i}>{l}</span>
        ))}
    </>
  );
}

export function BuyerDetailsBlock({ buyer, open }: { buyer: BuyerDetails; open?: boolean }) {
  const { t } = useTranslation("common");
  const d = buyer.delivery;
  const b = buyer.business;
  const place = (a: { postal_code?: string; city?: string; country_code?: string }) =>
    `${a.postal_code ?? ""} ${a.city ?? ""}, ${(a.country_code ?? "").toUpperCase()}`.trim();
  // React escapes the text: i18next must not escape it again ("&amp;").
  const title = b
    ? t("Ship to and invoice {{company}}", { company: b.company, interpolation: { escapeValue: false } })
    : t("Ship to");
  return (
    <details
      className="basis-full text-[13px] border-t border-[#e3e4e6] pt-3"
      open={open}
      data-testid="market-sale-buyer"
    >
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <div className="mt-3 grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        {d ? (
          <div className="flex flex-col gap-0.5" data-testid="market-sale-delivery">
            <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ifr-text-secondary">
              {t("Delivery address")}
            </span>
            <Lines lines={[`${d.first_name ?? ""} ${d.last_name ?? ""}`, d.address_1, place(d), d.phone]} />
          </div>
        ) : null}
        {b ? (
          <div className="flex flex-col gap-0.5" data-testid="market-sale-invoice">
            <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ifr-text-secondary">
              {t("Invoice to")}
            </span>
            <strong>{b.company}</strong>
            <span>
              {t("VAT number")}:{" "}
              <span style={mono} data-testid="market-sale-vat">
                {b.vat_number}
              </span>
            </span>
            <Lines lines={[`${b.first_name} ${b.last_name}`, b.address_1, place(b)]} />
            <span className="mt-1.5 text-ifr-text-secondary">
              {t("Check the VAT number before you issue the invoice:")}{" "}
              <a href={VIES} target="_blank" rel="noopener noreferrer" className="font-semibold">
                {t("VIES")}
              </a>
            </span>
          </div>
        ) : null}
      </div>
    </details>
  );
}
