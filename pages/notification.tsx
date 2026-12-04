// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2026 Dyne.org foundation <foundation@dyne.org>.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as
// published by the Free Software Foundation, either version 3 of the
// License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// Notifications (#981): one feed, newest first, with what still needs the
// person's action on top; filters for to do, marketplace and contributions.

import { Spinner } from "@bbtgnn/polaris-interfacer";
import NotificationRow from "components/notifications/NotificationRow";
import { useAuth } from "hooks/useAuth";
import { useInBoxContext } from "hooks/useInBox";
import useNotificationStatus from "hooks/useNotificationStatus";
import { buildFeed, feedCounts, FeedFilter, FeedGroup, groupFeed, InboxMessage } from "lib/notifications/feed";
import { useTranslation } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import Link from "next/link";
import { useMemo, useState } from "react";

const FILTERS: FeedFilter[] = ["all", "todo", "marketplace", "contributions"];

const Notification = () => {
  const { t } = useTranslation("notificationProps");
  const { client } = useAuth();
  const { messages, isLoading, error, mutateMessages } = useInBoxContext();
  const inbox = messages as InboxMessage[];
  const status = useNotificationStatus(inbox);
  const items = useMemo(() => buildFeed(inbox, status), [inbox, status]);
  const counts = feedCounts(items);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [marking, setMarking] = useState(false);
  const now = new Date();
  const sections = groupFeed(items, filter, now);

  const filterLabel: Record<FeedFilter, string> = {
    all: t("All"),
    todo: t("To do"),
    marketplace: t("Marketplace"),
    contributions: t("Contributions"),
  };
  const groupLabel: Record<FeedGroup, string> = {
    todo: t("To do"),
    today: t("Today"),
    week: t("This week"),
    earlier: t("Earlier"),
  };

  const markRead = async (ids: number[]) => {
    if (!client || !ids.length) return;
    // The inbox marks one message per call: send them together, refresh once.
    await Promise.allSettled(ids.map(id => client.inbox.markRead(id)));
    mutateMessages();
  };
  const markAll = async () => {
    setMarking(true);
    try {
      await markRead(items.filter(i => i.unread).map(i => i.id));
    } finally {
      setMarking(false);
    }
  };

  return (
    <div className="min-h-full bg-ifr-profile">
      <div className="mx-auto w-full max-w-[880px] px-4 md:px-8 pt-6 md:pt-10 pb-16">
        <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h1
              className="m-0 text-[28px] leading-[34px] md:text-[34px] md:leading-[40px] text-ifr-text-primary"
              style={{ fontFamily: "var(--ifr-font-heading)", fontWeight: 700 }}
            >
              {t("Notifications")}
            </h1>
            {!isLoading && !error ? (
              <p className="m-0 mt-1 text-[15px] text-ifr-text-secondary" data-testid="notification-summary">
                {[
                  counts.unread ? t("{{count}} unread", { count: counts.unread }) : t("All read"),
                  counts.todo ? t("{{count}} to do", { count: counts.todo }) : "",
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            ) : null}
          </div>
          {counts.unread > 0 ? (
            <button
              type="button"
              onClick={markAll}
              disabled={marking}
              className="h-9 px-3 text-[14px] font-semibold bg-ifr-surface border border-ifr rounded-[var(--ifr-radius-sm)] cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
              {marking ? t("Marking…") : t("Mark all as read")}
            </button>
          ) : null}
        </header>

        {items.length > 0 ? (
          <div
            role="group"
            aria-label={t("Show")}
            className="mt-5 -mx-4 px-4 md:mx-0 md:px-0 flex gap-2 overflow-x-auto"
            style={{ scrollbarWidth: "none" }}
          >
            {FILTERS.map(f => {
              const on = f === filter;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFilter(f)}
                  data-testid={`notification-filter-${f}`}
                  className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 text-[14px] rounded-full border cursor-pointer whitespace-nowrap"
                  style={{
                    background: on ? "var(--ifr-text-primary)" : "var(--ifr-bg-surface)",
                    color: on ? "var(--ifr-text-inverse)" : "var(--ifr-text-primary)",
                    borderColor: on ? "var(--ifr-text-primary)" : "var(--ifr-border)",
                    fontWeight: on ? 600 : 500,
                  }}
                >
                  {filterLabel[f]}
                  <span className="text-[12px]" style={{ opacity: 0.75 }}>
                    {counts[f]}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="mt-5">
          {isLoading ? (
            <div className="flex items-center gap-3 py-16 justify-center text-ifr-text-secondary">
              <Spinner size="small" />
              {t("Loading notifications...")}
            </div>
          ) : error ? (
            <EmptyBox
              title={t("Failed to load notifications")}
              action={
                <button
                  type="button"
                  onClick={() => mutateMessages()}
                  className="h-9 px-3 text-[14px] font-semibold bg-ifr-surface border border-ifr rounded-[var(--ifr-radius-sm)] cursor-pointer"
                >
                  {t("Retry")}
                </button>
              }
            />
          ) : items.length === 0 ? (
            <EmptyBox
              title={t("No notifications yet")}
              body={t("When someone buys from you, proposes a contribution or answers yours, you’ll see it here.")}
              action={
                <Link href="/">
                  <a className="text-[14px] font-semibold text-ifr-text-primary">{t("Go to home page")}</a>
                </Link>
              }
            />
          ) : sections.length === 0 ? (
            <EmptyBox
              title={filter === "todo" ? t("Nothing to do") : t("Nothing here yet")}
              body={
                filter === "todo"
                  ? t("Orders to fulfil, returns to answer and proposals to review will show up here.")
                  : undefined
              }
            />
          ) : (
            <div className="flex flex-col gap-6">
              {sections.map(({ group, items: rows }) => (
                <section
                  key={group}
                  aria-labelledby={`notification-group-${group}`}
                  data-testid={`notification-group-${group}`}
                >
                  <h2
                    id={`notification-group-${group}`}
                    className="m-0 mb-2 text-[15px] text-ifr-text-primary"
                    style={{ fontWeight: 600 }}
                  >
                    {groupLabel[group]}
                  </h2>
                  <ul className="m-0 p-0 list-none bg-ifr-surface border border-ifr rounded-[var(--ifr-radius-md)] overflow-hidden">
                    {rows.map(item => (
                      <NotificationRow key={item.id} item={item} now={now} onRead={id => markRead([id])} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function EmptyBox({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 px-5 py-8 bg-ifr-surface border border-ifr rounded-[var(--ifr-radius-md)]">
      <p
        className="m-0 text-[17px] text-ifr-text-primary"
        style={{ fontFamily: "var(--ifr-font-heading)", fontWeight: 700 }}
      >
        {title}
      </p>
      {body ? <p className="m-0 text-[15px] text-ifr-text-secondary">{body}</p> : null}
      {action}
    </div>
  );
}

export async function getServerSideProps({ locale }: any) {
  return {
    props: {
      ...(await serverSideTranslations(locale, ["signInProps", "notificationProps", "SideBarProps", "common"])),
    },
  };
}

export default Notification;
