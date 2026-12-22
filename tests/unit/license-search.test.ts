// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { findLicense, searchLicenses } from "../../lib/licenses/search";

const options = JSON.parse(readFileSync("lib/licenses/licenses.json", "utf8")).licenses.map(
  (license: { licenseId: string; name: string }) => ({ value: license.licenseId, label: license.name })
);

test("typing a bracket or a plus looks for that character", () => {
  for (const typed of ["(", "+", "Clear BSD (", "["])
    assert.deepEqual(
      searchLicenses(options, typed).map(o => o.label),
      options
        .map((o: { label: string }) => o.label)
        .filter((l: string) => l.toLowerCase().includes(typed.toLowerCase()))
    );
});

test("the search ignores capitals and an empty text keeps every licence", () => {
  assert.ok(searchLicenses(options, "cern open hardware").length > 0);
  assert.equal(searchLicenses(options, "").length, options.length);
});

test("every licence is found by its own id, not by one that contains it", () => {
  assert.equal(findLicense(options, "GPL-3.0-only")?.label, "GNU General Public License v3.0 only");
  for (const option of options) assert.equal(findLicense(options, option.value), option);
});
