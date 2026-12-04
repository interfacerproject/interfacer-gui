// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// One row of /notification: avatar · "Actor verb object" · time · one action.
// Unread rows have a dot and bold text; opening the object or the action
// marks the row read.

import { Avatar } from "components/market/ui";
import dayjs from "lib/dayjs";
import MdParser from "lib/MdParser";
import type { FeedItem } from "lib/notifications/feed";
import { useTranslation } from "next-i18next";
import Link from "next/link";

export default function NotificationRow({
  item,
  showTodo,
  onRead,
}: {
  item: FeedItem;
  /** Show the "To do" tag (outside the "To do" section, where it goes without saying). */
  showTodo: boolean;
  onRead: (id: number) => void;
}) {
  const { t } = useTranslation("notificationProps");
  const markRead = () => {
    if (item.unread) onRead(item.id);
  };
  const actor = item.actorName || t("Someone");
  const objectName = item.object.name || t("a project");

  return (
    <li
      data-testid={item.testid}
      data-unread={item.unread || undefined}
      data-todo={item.todo || undefined}
      className="relative flex gap-3 px-3 py-3.5 sm:px-4 border-b border-ifr last:border-b-0"
      style={{ background: item.unread ? "var(--ifr-bg-surface)" : "transparent" }}
    >
      <span
        aria-hidden="true"
        className="absolute left-1 top-[26px] w-1.5 h-1.5 rounded-full"
        style={{ background: item.unread ? "var(--ifr-green)" : "transparent" }}
      />
      <Avatar name={actor} size={36} />
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <div className="flex items-start gap-3">
          <p
            className="m-0 flex-1 min-w-0 text-[15px] leading-[22px] text-ifr-text-primary break-words"
            style={{ fontWeight: item.unread ? 600 : 400 }}
          >
            {item.unread ? <span className="sr-only">{`${t("Unread")}: `}</span> : null}
            <span className="font-semibold">{actor}</span> {t(item.verb)}{" "}
            {item.object.href ? (
              <Link href={item.object.href}>
                <a
                  className="font-semibold text-ifr-text-primary underline-offset-2 hover:underline"
                  onClick={markRead}
                >
                  {objectName}
                </a>
              </Link>
            ) : (
              <span className="font-semibold">{objectName}</span>
            )}
            {item.amount ? <span className="text-ifr-text-secondary">{` · ${item.amount}`}</span> : null}
          </p>
          <time
            dateTime={item.at.toISOString()}
            title={dayjs(item.at).format("D MMM YYYY, HH:mm")}
            className="shrink-0 text-[13px] leading-[22px] text-ifr-text-secondary whitespace-nowrap"
          >
            {dayjs(item.at).fromNow(true)}
          </time>
        </div>

        {item.quote ? (
          <div
            className="prose prose-sm max-w-none text-ifr-text-secondary line-clamp-3 pl-3 border-l-2 border-ifr"
            // MdParser escapes raw HTML and allows only safe links (F14).
            dangerouslySetInnerHTML={{ __html: MdParser.render(item.quote) }}
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          <Link href={item.action.href}>
            <a
              onClick={markRead}
              className="inline-flex items-center h-8 px-3 text-[13px] font-semibold no-underline rounded-[var(--ifr-radius-sm)] transition-colors"
              style={
                item.todo
                  ? { background: "var(--ifr-yellow)", color: "var(--ifr-text-primary)" }
                  : { border: "1px solid var(--ifr-border)", color: "var(--ifr-text-primary)" }
              }
            >
              {t(item.action.label)}
            </a>
          </Link>
          {item.todo && showTodo ? (
            <span className="text-[12px] font-semibold px-1.5 py-0.5 bg-ifr-yellow-bg text-ifr-yellow-text">
              {t("To do")}
            </span>
          ) : null}
          {item.outcome ? <span className="text-[13px] text-ifr-text-secondary">{t(item.outcome)}</span> : null}
          {item.unread ? (
            <button
              type="button"
              onClick={() => onRead(item.id)}
              className="ml-auto text-[13px] text-ifr-text-secondary bg-transparent border-0 cursor-pointer underline-offset-2 hover:underline"
            >
              {t("Mark as read")}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
