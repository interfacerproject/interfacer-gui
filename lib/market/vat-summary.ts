// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// How a VAT treatment (#1008, decided by Medusa) reads to the buyer at checkout
// and to the seller on the order. Labels are i18n keys (English source text).

import type { CartVat, OfferKind, VatReason } from "./types";

export function rateLabel(bps: number): string {
  return `${(bps / 100).toLocaleString("en", { maximumFractionDigits: 2 })}%`;
}

export interface SummaryRow {
  label: string;
  params?: Record<string, string>;
  cents: number;
}

// Why a business buyer still pays VAT.
const REASON_NOTES: Partial<Record<VatReason, string>> = {
  same_country: "You and the seller are in the same country: VAT is charged.",
  xi: "Sales to or from Northern Ireland: VAT is charged.",
  shipping_country:
    "No reverse charge: the goods are not shipped to the country of your VAT number, so VAT is charged.",
  vies_unavailable: "VIES could not confirm the VAT numbers right now, so VAT is charged.",
  seller_vies_invalid: "The seller's VAT number is not active on VIES, so VAT is charged.",
  buyer_vies_invalid: "VIES does not confirm your VAT number, so VAT is charged.",
};

export const REVERSE_CHARGE_NOTE = "Reverse charge: no VAT is charged; you account for it in your own VAT return.";

export function vatSummary(vat: CartVat | null | undefined): { rows: SummaryRow[]; note: string | null } {
  if (!vat || vat.kind === "none" || vat.rate_bps === null) return { rows: [], note: null };
  const rate = rateLabel(vat.rate_bps);
  if (vat.kind === "reverse_charge")
    return {
      rows: [
        { label: "Price without VAT", cents: vat.net_cents },
        { label: "VAT {{rate}}: reverse charge", params: { rate }, cents: 0 },
      ],
      note: REVERSE_CHARGE_NOTE,
    };
  return {
    rows: [{ label: "of which VAT {{rate}}", params: { rate }, cents: vat.vat_cents }],
    note: (vat.buyer_vat && vat.reason && REASON_NOTES[vat.reason]) || null,
  };
}

// What the buyer pays, in EUR: the listed price until the server has decided the
// treatment, then the amount it charges (the net under reverse charge).
export function payableEur(vat: CartVat | null | undefined, listedEur: number): number {
  return vat ? vat.charged_cents / 100 : listedEur;
}

// The payment on the buyer's own order: at the published price, or at that price
// without VAT.
export function paidSentence(vat: CartVat | null | undefined): string {
  return vat?.kind === "reverse_charge"
    ? "{{total}} to {{seller}}: the price they published, without VAT."
    : "{{total}} to {{seller}}, at the price they published.";
}

// What the seller writes on the invoice of a reverse-charge sale: guidance,
// pending the fiscal review (gui #942). English always, plus the seller's own
// language where we have it. Goods (an intra-Community supply) and services
// (taxed where the business buyer is established) follow different articles.
type Wording = { lang: string; text: string };
const GOODS_WORDING: Record<string, Wording> = {
  IT: { lang: "it", text: "Operazione non imponibile ai sensi dell'art. 41 D.L. 331/1993 – cessione intracomunitaria" },
  DE: {
    lang: "de",
    text: "Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b i.V.m. § 6a UStG)",
  },
  FR: { lang: "fr", text: "Exonération de TVA, article 262 ter I du CGI – livraison intracommunautaire" },
};

const SERVICE_WORDING: Record<string, Wording> = {
  IT: {
    lang: "it",
    text: "Operazione non soggetta a IVA ai sensi dell'art. 7-ter D.P.R. 633/1972 – inversione contabile",
  },
  DE: { lang: "de", text: "Steuerschuldnerschaft des Leistungsempfängers (nicht steuerbar, § 3a Abs. 2 UStG)" },
  FR: { lang: "fr", text: "Autoliquidation – TVA non applicable en France, article 259-1° du CGI" },
};

export function invoiceWording(vat: CartVat | null | undefined, offer?: OfferKind): Wording[] {
  if (!vat || vat.kind !== "reverse_charge") return [];
  const service = offer === "service";
  const out: Wording[] = [
    {
      lang: "en",
      text: service
        ? "Reverse charge – VAT due by the customer under Art. 44 and 196 Directive 2006/112/EC"
        : "Intra-community supply exempt under Art. 138 Directive 2006/112/EC – VAT due by the customer (reverse charge)",
    },
  ];
  const local = (service ? SERVICE_WORDING : GOODS_WORDING)[(vat.seller_vat ?? "").slice(0, 2)];
  return local ? [...out, local] : out;
}

// Standard and reduced VAT rates (basis points) the seller can pick from, by
// the prefix of their VAT number; any other rate can be typed.
const RATES: Record<string, number[]> = {
  AT: [2000, 1300, 1000],
  BE: [2100, 1200, 600],
  DE: [1900, 700],
  ES: [2100, 1000, 400],
  FR: [2000, 1000, 550, 210],
  IT: [2200, 1000, 500, 400],
  NL: [2100, 900],
  PT: [2300, 1300, 600],
};

export function ratePresets(vatNumber: string): number[] {
  return RATES[vatNumber.slice(0, 2).toUpperCase()] ?? [];
}

// "22" or "5,5" (percent) → basis points, 1..2700; null when it is not one.
export function percentToBps(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps >= 1 && bps <= 2700 ? bps : null;
}

// Why a business buyer paid VAT, as the seller reads it on the order.
const SELLER_REASONS: Partial<Record<VatReason, string>> = {
  same_country: "Buyer in your own country: VAT charged.",
  xi: "Northern Ireland: VAT charged.",
  shipping_country: "Not shipped to the country of the buyer's VAT number: VAT charged.",
  vies_unavailable: "VIES did not answer at checkout: VAT charged.",
  seller_vies_invalid: "VIES did not confirm your VAT number: VAT charged.",
  buyer_vies_invalid: "VIES did not confirm the buyer's VAT number: VAT charged.",
};

export function sellerReason(reason: VatReason | null | undefined): string | null {
  return (reason && SELLER_REASONS[reason]) || null;
}
