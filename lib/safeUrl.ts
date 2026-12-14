// SPDX-License-Identifier: AGPL-3.0-or-later

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A user-written link made safe for href, window.open or router.push: only
 * http(s) survives. A bare host ("github.com/x") gets https://. Anything else
 * (javascript:, data:, vbscript:, file:, …) is undefined, so callers render no
 * link at all. Tabs and newlines are dropped first, as browsers drop them.
 */
export function safeExternalUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\t\n\r]/g, "").trim();
  if (!text) return undefined;
  try {
    const url = new URL(SCHEME.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}
