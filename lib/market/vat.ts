// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// A business buyer's company name and EU VAT number (#961). Only the FORMAT is
// checked, per country prefix, with the same rules as Medusa
// (interfacer-medusa: modules/interfacer/business-buyer.ts), which checks them
// again. The seller is the merchant of record: they check the number and issue
// the invoice. Nothing here changes the price (no reverse charge).

import type { BillingAddress, ShippingAddress } from "./types";

// Official VIES formats, without the country prefix. Greece is "EL", Northern
// Ireland "XI".
const VAT_FORMATS: Record<string, RegExp> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/,
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{10}01$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
  XI: /^(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/,
};

export const COMPANY_MAX = 200;

// The VAT prefix of an address country (ISO 3166 alpha-2, any case).
export function vatPrefix(country: string): string {
  const c = country.trim().toUpperCase();
  return c === "GR" ? "EL" : c;
}

// The form Medusa stores: upper case, no spaces, dots or dashes, prefixed with
// the billing country's VAT prefix when the buyer typed the digits only.
export function normalizeVat(raw: string, country: string): string {
  const v = raw
    .toUpperCase()
    .replace(/[\s.\-]/g, "")
    .replace(/^GR(?=\d)/, "EL");
  return /^[A-Z]{2}/.test(v) && v.slice(0, 2) in VAT_FORMATS ? v : vatPrefix(country) + v;
}

export type BusinessProblem =
  | "company_name_required"
  | "company_name_invalid"
  | "vat_number_required"
  | "vat_number_invalid"
  | "vat_country_mismatch"
  | "billing_address_required";

// A normalized VAT number for this billing country, or the reason it is not one.
export function vatProblem(vat: string, country: string): BusinessProblem | null {
  if (!vat) return "vat_number_required";
  const prefix = vat.slice(0, 2);
  const format = VAT_FORMATS[prefix];
  if (!format || vat !== normalizeVat(vat, country) || !format.test(vat.slice(2))) return "vat_number_invalid";
  if (prefix !== vatPrefix(country)) return "vat_country_mismatch";
  return null;
}

// What the buyer typed in the checkout's business section.
export interface BusinessForm {
  company: string;
  vat_number: string;
  // Billing address: the delivery address unless the buyer gives another one.
  same_as_delivery: boolean;
  billing: Pick<ShippingAddress, "first_name" | "last_name" | "address_1" | "postal_code" | "city" | "country_code">;
}

// The cart's billing address for a business buyer, or the first problem the
// buyer has to fix.
export function businessBilling(
  form: BusinessForm,
  delivery: ShippingAddress
): { billing: BillingAddress } | { problem: BusinessProblem } {
  const company = form.company.trim();
  if (!company) return { problem: "company_name_required" };
  if (company.length > COMPANY_MAX || /[\u0000-\u001f\u007f]/.test(company)) return { problem: "company_name_invalid" };
  const from = form.same_as_delivery ? delivery : form.billing;
  const address = {
    first_name: from.first_name.trim(),
    last_name: from.last_name.trim(),
    address_1: from.address_1.trim(),
    postal_code: from.postal_code.trim(),
    city: from.city.trim(),
    country_code: from.country_code.trim().toLowerCase(),
  };
  if (!address.address_1 || !address.postal_code || !address.city || !address.country_code)
    return { problem: "billing_address_required" };
  const vat = form.vat_number.trim() ? normalizeVat(form.vat_number, address.country_code) : "";
  const problem = vatProblem(vat, address.country_code);
  if (problem) return { problem };
  return { billing: { ...address, company, metadata: { vat_number: vat } } };
}

// Clears a business billing address left on a cart by an earlier attempt.
export const PRIVATE_BILLING: Pick<BillingAddress, "company" | "metadata"> = {
  company: "",
  metadata: { vat_number: "" },
};
