// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  invoiceWording,
  paidSentence,
  payableEur,
  percentToBps,
  ratePresets,
  rateLabel,
  sellerReason,
  vatSummary,
} from "../../lib/market/vat-summary";
import type { CartVat } from "../../lib/market/types";

const base: CartVat = {
  kind: "vat_included",
  reason: "private_buyer",
  rate_bps: 2200,
  seller_vat: "IT12345678902",
  buyer_vat: null,
  vies: null,
  lines: [
    {
      variant_id: "v1",
      quantity: 2,
      unit_gross_cents: 1995,
      unit_net_cents: 1635,
      unit_vat_cents: 360,
      unit_charged_cents: 1995,
    },
  ],
  gross_cents: 3990,
  net_cents: 3270,
  vat_cents: 720,
  charged_cents: 3990,
};
const rc: CartVat = {
  ...base,
  kind: "reverse_charge",
  reason: null,
  buyer_vat: "DE123456784",
  vies: { seller_check_id: "a", buyer_check_id: "b", request_identifier: "WAPI2", checked_at: "2026-12-21T10:00:00Z" },
  charged_cents: 3270,
};

test("rates read as percentages", () => {
  assert.equal(rateLabel(2200), "22%");
  assert.equal(rateLabel(550), "5.5%");
  assert.equal(rateLabel(1), "0.01%");
});

test("no treatment, or a seller without VAT: nothing to add to the summary", () => {
  assert.deepEqual(vatSummary(null), { rows: [], note: null });
  assert.deepEqual(
    vatSummary({ ...base, kind: "none", reason: "seller_not_registered", rate_bps: null, vat_cents: 0 }),
    {
      rows: [],
      note: null,
    }
  );
});

test("VAT included: one 'of which VAT' row; a private buyer gets no note", () => {
  assert.deepEqual(vatSummary(base), {
    rows: [{ label: "of which VAT {{rate}}", params: { rate: "22%" }, cents: 720 }],
    note: null,
  });
});

test("reverse charge: net total, VAT not charged, and what the buyer must do", () => {
  assert.deepEqual(vatSummary(rc), {
    rows: [
      { label: "Price without VAT", cents: 3270 },
      { label: "VAT {{rate}}: reverse charge", params: { rate: "22%" }, cents: 0 },
    ],
    note: "Reverse charge: no VAT is charged; you account for it in your own VAT return.",
  });
});

test("a business buyer who still pays VAT is told why", () => {
  const note = (reason: CartVat["reason"]) => vatSummary({ ...base, buyer_vat: "DE123456784", reason }).note;
  assert.match(note("same_country")!, /same country/);
  assert.match(note("xi")!, /Northern Ireland/);
  assert.match(note("shipping_country")!, /shipped to the country of your VAT number/);
  assert.match(note("vies_unavailable")!, /could not confirm/);
  assert.match(note("seller_vies_invalid")!, /seller's VAT number/);
  assert.match(note("buyer_vies_invalid")!, /your VAT number/);
});

test("invoice wording for the seller: only under reverse charge, in English and the seller's language", () => {
  assert.deepEqual(invoiceWording(base), []);
  const it = invoiceWording(rc);
  assert.equal(it.length, 2);
  assert.match(it[0].text, /Art\. 138 Directive 2006\/112\/EC/);
  assert.equal(it[1].lang, "it");
  assert.match(it[1].text, /art\. 41/);
  const nl = invoiceWording({ ...rc, seller_vat: "NL123456789B01" });
  assert.equal(nl.length, 1); // no local wording for this country yet: English only
});

test("a service is invoiced under the rule of services, not as goods shipped to another country", () => {
  assert.deepEqual(invoiceWording(base, "service"), []);
  for (const seller_vat of ["IT12345678902", "DE123456789", "FR12345678901", "NL123456789B01"]) {
    const wording = invoiceWording({ ...rc, seller_vat }, "service");
    assert.match(wording[0].text, /^Reverse charge.*Art\. 44 and 196 Directive 2006\/112\/EC/);
    assert.equal(wording.length, seller_vat.startsWith("NL") ? 1 : 2);
    for (const w of wording)
      assert.doesNotMatch(w.text, /138|art\. 41|§ 6a|262 ter|[Ii]ntra-?community|intracom|innergemeinschaftliche/);
  }
  assert.match(invoiceWording(rc, "service")[1].text, /art\. 7-ter D\.P\.R\. 633\/1972/);
  assert.deepEqual(invoiceWording(rc, "product"), invoiceWording(rc));
});

test("the seller picks their rate from their country's VAT rates, or types another one", () => {
  assert.deepEqual(ratePresets("IT12345678902"), [2200, 1000, 500, 400]);
  assert.deepEqual(ratePresets("DE123456789"), [1900, 700]);
  assert.deepEqual(ratePresets("LU12345678"), []);
  assert.deepEqual(ratePresets(""), []);
  assert.equal(percentToBps("22"), 2200);
  assert.equal(percentToBps("5,5"), 550);
  assert.equal(percentToBps("8.25"), 825);
  assert.equal(percentToBps("0"), null);
  assert.equal(percentToBps("27.5"), null);
  assert.equal(percentToBps("abc"), null);
  assert.equal(percentToBps("1.234"), null);
});

test("the seller reads why a business buyer was charged VAT", () => {
  assert.equal(sellerReason(null), null);
  assert.equal(sellerReason("private_buyer"), null);
  assert.match(sellerReason("shipping_country")!, /shipped to/);
  assert.match(sellerReason("seller_vies_invalid")!, /your VAT number/);
  assert.match(sellerReason("buyer_vies_invalid")!, /buyer's VAT number/);
});

test("what the buyer pays: the listed price until the server decides, then the amount it charges", () => {
  assert.equal(payableEur(null, 39.9), 39.9);
  assert.equal(payableEur(base, 39.9), 39.9);
  assert.equal(payableEur(rc, 39.9), 32.7);
});

test("the buyer's order says when the price was paid without VAT", () => {
  assert.equal(paidSentence(rc), "{{total}} to {{seller}}: the price they published, without VAT.");
  assert.equal(paidSentence(base), "{{total}} to {{seller}}, at the price they published.");
  assert.equal(paidSentence(undefined), "{{total}} to {{seller}}, at the price they published.");
});
