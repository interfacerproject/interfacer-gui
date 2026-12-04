// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// One row of /notification: the actor's avatar with a badge for the kind of
// event, one sentence, when, a line on what to do next, one action. Unread
// rows are tinted, with a dot on the avatar; opening the object or the action
// marks the row read, and so does the check button.

import {
  BanIcon,
  CashIcon,
  ChatAltIcon,
  CheckIcon,
  CubeIcon,
  LinkIcon,
  MinusCircleIcon,
  ReplyIcon,
  ShoppingBagIcon,
  TruckIcon,
  UserAddIcon,
  XIcon,
} from "@heroicons/react/solid";
import { Avatar } from "components/market/ui";
import MdParser from "lib/MdParser";
import type { FeedItem, NoticeKind } from "lib/notifications/feed";
import { fullDate, sentenceParts, SLOT_MARKERS, timeAgo } from "lib/notifications/time";
import { useTranslation } from "next-i18next";
import Link from "next/link";
import { useRouter } from "next/router";

type Tone = "todo" | "positive" | "neutral";

const BADGE: Record<NoticeKind, { icon: typeof CheckIcon; tone: Tone }> = {
  order: { icon: ShoppingBagIcon, tone: "todo" },
  build: { icon: CubeIcon, tone: "todo" },
  return: { icon: ReplyIcon, tone: "todo" },
  cancel: { icon: BanIcon, tone: "todo" },
  proposal: { icon: ChatAltIcon, tone: "todo" },
  delivered: { icon: TruckIcon, tone: "positive" },
  refund: { icon: CashIcon, tone: "positive" },
  accepted: { icon: CheckIcon, tone: "positive" },
  added: { icon: UserAddIcon, tone: "positive" },
  declined: { icon: XIcon, tone: "neutral" },
  cited: { icon: LinkIcon, tone: "neutral" },
  withdrawn: { icon: MinusCircleIcon, tone: "neutral" },
};

const TONE: Record<Tone, { background: string; color: string }> = {
  todo: { background: "var(--ifr-yellow)", color: "var(--ifr-text-primary)" },
  positive: { background: "var(--ifr-green)", color: "var(--ifr-text-inverse)" },
  neutral: { background: "var(--ifr-text-secondary)", color: "var(--ifr-text-inverse)" },
};

export default function NotificationRow({
  item,
  onRead,
  now,
}: {
  item: FeedItem;
  onRead: (id: number) => void;
  now: Date;
}) {
  const { t } = useTranslation("notificationProps");
  const { locale } = useRouter();
  const markRead = () => {
    if (item.unread) onRead(item.id);
  };
  const actor = item.actorName || t("Someone");
  const objectName = item.object.name || t("a project");
  const badge = BADGE[item.kind];
  // A handled request or order keeps its kind but loses the to-do colour.
  const tone: Tone = badge.tone === "todo" && !item.todo ? "neutral" : badge.tone;
  const BadgeIcon = badge.icon;

  const sentence = sentenceParts(t(item.sentence, { ...SLOT_MARKERS, interpolation: { escapeValue: false } }));
  const slot = (name: "actor" | "object" | "amount", key: number) => {
    if (name === "actor")
      return (
        <span key={key} className="font-semibold">
          {actor}
        </span>
      );
    if (name === "amount")
      return (
        <span key={key} className="font-semibold whitespace-nowrap">
          {item.amount}
        </span>
      );
    return item.object.href ? (
      <Link key={key} href={item.object.href}>
        <a
          onClick={markRead}
          className="font-semibold text-ifr-text-primary underline decoration-[var(--ifr-border)] underline-offset-[3px] hover:decoration-current"
        >
          {objectName}
        </a>
      </Link>
    ) : (
      <span key={key} className="font-semibold">
        {objectName}
      </span>
    );
  };

  return (
    <li
      data-testid={item.testid}
      data-unread={item.unread || undefined}
      data-todo={item.todo || undefined}
      className="flex gap-4 px-4 py-4 sm:px-5 border-b border-ifr last:border-b-0"
      style={{ background: item.unread ? "var(--ifr-green-bg)" : "var(--ifr-bg-surface)" }}
    >
      <div className="relative shrink-0 w-10 h-10">
        <Avatar name={actor} size={40} />
        <span
          aria-hidden="true"
          className="absolute -right-2 -bottom-1.5 flex items-center justify-center w-5 h-5 rounded-full"
          style={{ ...TONE[tone], boxShadow: "0 0 0 2px var(--ifr-bg-surface)" }}
        >
          <BadgeIcon width={12} height={12} />
        </span>
        {item.unread ? (
          <span
            aria-hidden="true"
            className="absolute -left-1 -top-1 w-2.5 h-2.5 rounded-full"
            style={{ background: "var(--ifr-green)", boxShadow: "0 0 0 2px var(--ifr-green-bg)" }}
          />
        ) : null}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-start gap-2">
          <p className="m-0 flex-1 min-w-0 text-[15px] leading-[22px] text-ifr-text-primary break-words">
            {item.unread ? <span className="sr-only">{`${t("Unread")}: `}</span> : null}
            {sentence.map((part, i) => (part.slot ? slot(part.slot, i) : part.text))}
          </p>
          <time
            dateTime={item.at.toISOString()}
            title={fullDate(item.at, locale)}
            className="shrink-0 pt-px text-[13px] leading-[21px] text-ifr-text-secondary whitespace-nowrap"
          >
            {timeAgo(item.at, now, locale)}
          </time>
          {item.unread ? (
            <button
              type="button"
              onClick={() => onRead(item.id)}
              aria-label={t("Mark as read")}
              title={t("Mark as read")}
              className="shrink-0 -my-1 -mr-1.5 flex items-center justify-center w-7 h-7 rounded-full bg-transparent border-0 cursor-pointer text-ifr-text-secondary hover:bg-[var(--ifr-bg-surface)] hover:text-ifr-green focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--ifr-green)]"
            >
              <CheckIcon width={16} height={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {item.quote ? (
          <div
            className="mt-2 px-3 py-2 text-[14px] leading-[21px] text-ifr-text-primary rounded-[var(--ifr-radius-sm)] line-clamp-3 [&_p]:m-0"
            style={{ background: "var(--ifr-bg-quote)" }}
            // MdParser escapes raw HTML and allows only safe links (F14).
            dangerouslySetInnerHTML={{ __html: MdParser.render(item.quote) }}
          />
        ) : null}

        {item.hint ? (
          <p className="m-0 mt-1 text-[14px] leading-[20px] text-ifr-text-secondary">{t(item.hint)}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-3">
          <Link href={item.action.href}>
            <a
              onClick={markRead}
              className="inline-flex items-center h-8 px-3 text-[13px] font-semibold no-underline rounded-[var(--ifr-radius-sm)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ifr-green)]"
              style={
                item.todo
                  ? { background: "var(--ifr-yellow)", color: "var(--ifr-text-primary)" }
                  : {
                      background: "var(--ifr-bg-surface)",
                      border: "1px solid var(--ifr-border)",
                      color: "var(--ifr-text-primary)",
                    }
              }
            >
              {t(item.action.label)}
            </a>
          </Link>
          {item.outcome ? (
            <span
              className="inline-flex items-center gap-1 text-[13px] font-medium"
              style={{
                color: item.outcome.tone === "positive" ? "var(--ifr-green-status-text)" : "var(--ifr-text-secondary)",
              }}
            >
              {item.outcome.tone === "positive" ? <CheckIcon width={14} height={14} aria-hidden="true" /> : null}
              {t(item.outcome.label)}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
