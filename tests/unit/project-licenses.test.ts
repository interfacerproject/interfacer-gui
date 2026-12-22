// SPDX-License-Identifier: AGPL-3.0-or-later
// The project page lists every license a project declares (center column).
import assert from "node:assert/strict";
import { test } from "node:test";
import { projectLicenses } from "../../lib/licenses/projectLicenses";

const KNOWN: Record<string, string> = {
  "CERN-OHL-S-2.0": "CERN Open Hardware Licence Version 2 - Strongly Reciprocal",
  "GPL-3.0-or-later": "GNU General Public License v3.0 or later",
  "CC-BY-SA-4.0": "Creative Commons Attribution Share Alike 4.0 International",
};
const lookup = (id: string) => (KNOWN[id] ? { licenseId: id, name: KNOWN[id] } : undefined);

test("lists every scoped license, then the main one if it is not already there", () => {
  const ls = projectLicenses(
    {
      license: "CERN-OHL-S-2.0",
      metadata: {
        licenses: [
          { scope: "Hardware", licenseId: "CERN-OHL-S-2.0" },
          { scope: "Software", licenseId: "GPL-3.0-or-later" },
          { scope: "Documentation", licenseId: "CC-BY-SA-4.0" },
        ],
      },
    },
    lookup
  );
  assert.deepEqual(
    ls.map(l => `${l.scope}:${l.id}`),
    ["Hardware:CERN-OHL-S-2.0", "Software:GPL-3.0-or-later", "Documentation:CC-BY-SA-4.0"]
  );
  assert.equal(ls[0].name, KNOWN["CERN-OHL-S-2.0"]);
  assert.equal(ls[0].url, "https://spdx.org/licenses/CERN-OHL-S-2.0.html");
});

test("a project with only the main license shows it without a scope", () => {
  assert.deepEqual(projectLicenses({ license: "GPL-3.0-or-later" }, lookup), [
    {
      id: "GPL-3.0-or-later",
      scope: undefined,
      name: KNOWN["GPL-3.0-or-later"],
      url: "https://spdx.org/licenses/GPL-3.0-or-later.html",
    },
  ]);
});

test("unknown ids are shown as written, without a link; NOASSERTION is marked unknown", () => {
  const ls = projectLicenses(
    { license: "NOASSERTION", metadata: { licenses: [{ scope: "Hardware", licenseId: "My-Own-License" }] } },
    lookup
  );
  assert.deepEqual(ls, [
    { id: "My-Own-License", scope: "Hardware" },
    { id: "NOASSERTION", scope: undefined, unknown: true },
  ]);
});

test("nothing declared, or malformed metadata, gives an empty list", () => {
  assert.deepEqual(projectLicenses({}, lookup), []);
  assert.deepEqual(projectLicenses({ license: "  ", metadata: { licenses: "oops" } }, lookup), []);
  assert.deepEqual(projectLicenses({ metadata: { licenses: [null, { scope: "x" }] } }, lookup), []);
});
