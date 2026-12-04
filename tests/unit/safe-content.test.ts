// SPDX-License-Identifier: AGPL-3.0-or-later
// F14: user-written Markdown and URLs must never become script on the GUI origin.
import assert from "node:assert/strict";
import { test } from "node:test";
import MdParser from "../../lib/MdParser";
import { safeExternalUrl } from "../../lib/safeUrl";

const render = (md: string) => MdParser.render(md);

test("raw HTML in Markdown is shown as text, never as markup", () => {
  const html = render('Hello <img src="x" onerror="window.__f14 = 1"> and <script>window.__f14 = 1</script>');
  assert.doesNotMatch(html, /<img|<script/i);
  assert.match(html, /&lt;img src=/);
  assert.match(html, /&lt;script&gt;/);
});

test("inline HTML blocks and event attributes are escaped", () => {
  const html = render('<div onclick="window.__f14 = 1">x</div>\n\n<iframe src="https://example.org"></iframe>');
  assert.doesNotMatch(html, /<div|<iframe/i);
});

for (const href of [
  "javascript:window.__f14=1",
  "JaVaScRiPt:window.__f14=1",
  "java&#x73;cript:window.__f14=1",
  " javascript:window.__f14=1",
  "vbscript:x",
  "data:text/html;base64,PHNjcmlwdD4=",
  "file:///etc/hosts",
  "blob:https://example.org/x",
]) {
  test(`Markdown link with ${JSON.stringify(href)} is not a link`, () => {
    const html = render(`[click](${href}) ![img](${href})`);
    assert.doesNotMatch(html, /href="(?!https?:|mailto:|\/|#)/i);
    assert.doesNotMatch(html, /src="(?!https?:|\/|data:image\/)/i);
    assert.doesNotMatch(html, /href="[^"]*script/i);
  });
}

test("ordinary Markdown still renders", () => {
  const html = render(
    "# Title\n\n**bold** [site](https://example.org) [doc](/project/1) [mail](mailto:a@example.org) ![p](https://example.org/a.png)\n\nhttps://example.org/auto"
  );
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<a href="https:\/\/example\.org">site<\/a>/);
  assert.match(html, /<a href="\/project\/1">doc<\/a>/);
  assert.match(html, /<a href="mailto:a@example\.org">mail<\/a>/);
  assert.match(html, /<img src="https:\/\/example\.org\/a\.png" alt="p">/);
  assert.match(html, /<a href="https:\/\/example\.org\/auto">/);
});

test("the shared parser keeps raw HTML off", () => {
  assert.equal(MdParser.options.html, false);
});

test("safeExternalUrl keeps http(s) links and adds https to bare hosts", () => {
  assert.equal(safeExternalUrl("https://github.com/a/b"), "https://github.com/a/b");
  assert.equal(safeExternalUrl("http://example.org/x?y=1"), "http://example.org/x?y=1");
  assert.equal(safeExternalUrl("  github.com/a/b "), "https://github.com/a/b");
});

for (const bad of [
  "javascript:window.__f14=1",
  "JAVASCRIPT:window.__f14=1",
  "\tjavascript:window.__f14=1",
  "java\nscript:window.__f14=1",
  "data:text/html,x",
  "vbscript:x",
  "file:///etc/hosts",
  "mailto:a@example.org",
  "",
  "   ",
  undefined,
  null,
  42,
]) {
  test(`safeExternalUrl refuses ${JSON.stringify(bad)}`, () => {
    assert.equal(safeExternalUrl(bad as unknown), undefined);
  });
}

// Model files come from project metadata, which any owner can write.
import findProjectModels from "../../lib/findProjectModels";

test("model links from metadata are http(s) or app paths only", () => {
  const evil = "javascript:window.__f14=1";
  const models = findProjectModels({
    metadata: {
      model: evil,
      modelUrl: " JavaScript:window.__f14=1",
      models: [
        { url: evil, name: "a.stl" },
        { url: "https://example.org/b.stl", downloadUrl: evil },
        { storage: "dpp", id: "f1", hash: "h1", name: "c.stl", downloadUrl: evil },
        "data:text/html,x",
      ],
    },
  } as any);
  assert.ok(models.length >= 2, "the safe entries are kept");
  for (const m of models) {
    for (const href of [m.url, m.downloadUrl]) {
      assert.match(href, /^(https?:\/\/|\/)/, `unsafe model link ${href}`);
    }
  }
  assert.ok(models.some(m => m.url === "https://example.org/b.stl" && m.downloadUrl === "https://example.org/b.stl"));
});
