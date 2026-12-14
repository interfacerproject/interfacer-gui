// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from "node:assert/strict";
import { test } from "node:test";
import { ProjectType } from "../../components/types";
import { createProjectSchema } from "../../components/partials/create/project/CreateProjectForm.schema";

// What the create form holds when the user typed only a title.
const titled = (title: string) => ({
  main: { title, description: "", link: "", tags: [], bom: "", complexity: "" },
  productFilters: {},
  serviceFilters: {},
  linkedDesign: "",
  location: { locationName: "", locationData: null, remote: false },
  images: [],
  modelFiles: [],
  declarations: { repairable: "", recyclable: "", certifications: [] },
  contributors: [],
  relations: [],
  licenses: [],
  machines: {},
  materials: {},
  power: {},
});

const valid = (values: unknown, projectType: ProjectType) =>
  createProjectSchema().isValid(values, { context: { projectType } });

for (const projectType of [ProjectType.PRODUCT, ProjectType.DESIGN]) {
  test(`a ${projectType} needs a title only`, async () => {
    assert.equal(await valid(titled("Lamp"), projectType), true);
    assert.equal(await valid(titled(""), projectType), false);
  });

  test(`a ${projectType} link, when given, must still be a URL`, async () => {
    const values = titled("Lamp");
    values.main.link = "not a url";
    assert.equal(await valid(values, projectType), false);
  });
}

for (const projectType of [ProjectType.SERVICE, ProjectType.MACHINE]) {
  test(`a ${projectType} still needs its link and an image`, async () => {
    assert.equal(await valid(titled("Lathe"), projectType), false);
    const values: any = titled("Lathe");
    values.main.link = "https://example.org/lathe";
    assert.equal(await valid(values, projectType), false);
    values.images = [{ name: "lathe.png" }];
    assert.equal(await valid(values, projectType), true);
  });
}
