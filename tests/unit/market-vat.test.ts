// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.

import assert from "node:assert/strict";
import { test } from "node:test";
import { businessBilling, normalizeVat, vatProblem, type BusinessForm } from "../../lib/market/vat";

const DELIVERY = {
  first_name: "Ada",
  last_name: "Rossi",
  address_1: "Via Roma 1",
  city: "Roma",
  postal_code: "00100",
  country_code: "it",
};
const FORM: BusinessForm = {
  company: " Officina Rossi S.r.l. ",
  vat_number: "it 123 456 789 01",
  same_as_delivery: true,
  billing: { first_name: "", last_name: "", address_1: "", postal_code: "", city: "", country_code: "it" },
};

test("the VAT number is stored upper case, without separators, with the billing country's prefix", () => {
  assert.equal(normalizeVat("it 123.456.789-01", "it"), "IT12345678901");
  assert.equal(normalizeVat("12345678901", "it"), "IT12345678901");
  assert.equal(normalizeVat("123456789b01", "nl"), "NL123456789B01");
  assert.equal(normalizeVat("GR123456789", "gr"), "EL123456789");
});

test("formats are checked per country, like the marketplace does", () => {
  assert.equal(vatProblem("IT12345678901", "it"), null);
  assert.equal(vatProblem("DE123456789", "de"), null);
  assert.equal(vatProblem("ATU12345678", "at"), null);
  assert.equal(vatProblem("", "it"), "vat_number_required");
  assert.equal(vatProblem("IT1234567890", "it"), "vat_number_invalid");
  assert.equal(vatProblem("DE123456789", "it"), "vat_country_mismatch");
});

test("a business buyer's billing address defaults to the delivery address", () => {
  assert.deepEqual(businessBilling(FORM, DELIVERY), {
    billing: { ...DELIVERY, company: "Officina Rossi S.r.l.", metadata: { vat_number: "IT12345678901" } },
  });
});

test("another billing address sets the country the VAT number must be from", () => {
  const form = {
    ...FORM,
    vat_number: "123456789",
    same_as_delivery: false,
    billing: {
      first_name: "",
      last_name: "",
      address_1: "Hauptstr. 2",
      postal_code: "10115",
      city: "Berlin",
      country_code: "de",
    },
  };
  const out = businessBilling(form, DELIVERY);
  assert.ok("billing" in out);
  assert.equal(out.billing.metadata.vat_number, "DE123456789");
  assert.equal(out.billing.city, "Berlin");
  assert.deepEqual(businessBilling({ ...form, vat_number: "IT12345678901" }, DELIVERY), {
    problem: "vat_country_mismatch",
  });
  assert.deepEqual(businessBilling({ ...form, billing: { ...form.billing, city: " " } }, DELIVERY), {
    problem: "billing_address_required",
  });
});

test("the buyer is told what to fix, first the company then the VAT number", () => {
  assert.deepEqual(businessBilling({ ...FORM, company: "  " }, DELIVERY), { problem: "company_name_required" });
  assert.deepEqual(businessBilling({ ...FORM, company: "x".repeat(201) }, DELIVERY), {
    problem: "company_name_invalid",
  });
  assert.deepEqual(businessBilling({ ...FORM, vat_number: "" }, DELIVERY), { problem: "vat_number_required" });
  assert.deepEqual(businessBilling({ ...FORM, vat_number: "IT123" }, DELIVERY), { problem: "vat_number_invalid" });
});
