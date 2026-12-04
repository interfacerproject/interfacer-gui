// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Short, localized "when" for a notification: "now", "5 min. ago",
// "yesterday", "3 days ago", then a date ("24 Nov", "3 Mar 2025").

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(at: Date, now: Date, locale = "en"): string {
  const diff = Math.max(0, now.getTime() - at.getTime());
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (diff < MINUTE) return rtf.format(0, "second");
  if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), "minute");
  if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), "hour");
  if (diff < 7 * DAY) return rtf.format(-Math.floor(diff / DAY), "day");
  const sameYear = at.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(at);
}

/** Full date and time for the tooltip. */
export function fullDate(at: Date, locale = "en"): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
}

// Values to pass to t() for a sentence, so the translated text keeps markers
// where the names go; sentenceParts then splits on them. Accepts the bare
// {{slot}} form too, in case a translation is missing.
export const SLOT_MARKERS = { actor: "\u27e6actor\u27e7", object: "\u27e6object\u27e7", amount: "\u27e6amount\u27e7" };

type Slot = "actor" | "object" | "amount";
const SLOT = /(\u27e6(?:actor|object|amount)\u27e7|\{\{(?:actor|object|amount)\}\})/;

/** A translated sentence as text parts and named slots, in the language's own order. */
export function sentenceParts(sentence: string): Array<{ slot?: Slot; text: string }> {
  return sentence
    .split(SLOT)
    .filter(Boolean)
    .map(part => {
      const slot = /^(?:\u27e6(actor|object|amount)\u27e7|\{\{(actor|object|amount)\}\})$/.exec(part);
      return slot ? { slot: (slot[1] || slot[2]) as Slot, text: "" } : { text: part };
    });
}
