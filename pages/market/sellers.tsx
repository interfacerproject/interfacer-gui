// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// For Interfacer administrators: who asks to sell, and who may. Each answer is
// signed with the administrator's wallet; Medusa decides who is one.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { useTranslation } from "next-i18next";
import { NextPageWithLayout } from "../_app";
import { useAuth } from "hooks/useAuth";
import { useInBoxContext } from "hooks/useInBox";
import { useMarketClient } from "hooks/useMarketClient";
import { sellerDecisionNotice, sendMarketNotice } from "lib/market/notify";
import type { SellerApproval, SellerDecision } from "lib/market/types";
import {
  MARKET_CONTAINER,
  MarketHero,
  MarketNotice,
  Panel,
  SectionTitle,
  StatusChip,
  heading,
  secondaryButton,
} from "components/market/ui";

export async function getStaticProps({ locale }: { locale: string }) {
  return {
    props: {
      publicPage: true,
      ...(await serverSideTranslations(locale, ["common", "signInProps", "SideBarProps"])),
    },
  };
}

function SellerRow({
  approval: a,
  busy,
  onDecide,
}: {
  approval: SellerApproval;
  busy: boolean;
  onDecide: (decision: SellerDecision["decision"], reason: string) => void;
}) {
  const { t } = useTranslation("common");
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");

  return (
    <li data-testid="market-seller-row" data-person={a.person_id} data-status={a.status}>
      <Panel className="p-5 flex flex-col gap-3 text-[14px]">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/profile/${a.person_id}`}>
            <a className="text-[17px] text-ifr-text-primary break-all" style={heading}>
              {a.person_name || a.person_id}
            </a>
          </Link>
          <StatusChip tone={a.status === "approved" ? "green" : a.status === "pending" ? "amber" : "red"}>
            {a.status === "approved"
              ? t("Approved")
              : a.status === "pending"
              ? t("Waiting for approval")
              : t("Not approved")}
          </StatusChip>
          <span className="text-[13px] text-ifr-text-secondary">{new Date(a.updated_at).toLocaleDateString()}</span>
        </div>
        {a.note ? <p className="m-0 whitespace-pre-line break-words">{a.note}</p> : null}
        {refusing ? (
          <label className="flex flex-col gap-1 font-semibold text-[13px]">
            {t("Why? They will read this.")}
            <textarea
              className="px-2 py-2 rounded-[6px] border border-ifr bg-ifr-surface font-normal text-[14px]"
              rows={2}
              maxLength={1000}
              value={reason}
              onChange={e => setReason(e.target.value)}
              data-testid="market-seller-reason"
            />
          </label>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {refusing ? (
            <>
              <button
                type="button"
                className={`${secondaryButton} disabled:opacity-60`}
                disabled={busy || !reason.trim()}
                onClick={() => onDecide("reject", reason.trim())}
                data-testid="market-seller-reject-confirm"
              >
                {busy ? t("Signing…") : a.status === "approved" ? t("Suspend seller") : t("Reject request")}
              </button>
              <button type="button" className={secondaryButton} onClick={() => setRefusing(false)}>
                {t("Cancel")}
              </button>
            </>
          ) : (
            <>
              {a.status !== "approved" ? (
                <button
                  type="button"
                  className="h-11 px-[18px] rounded-[6px] bg-ifr-green text-white font-semibold disabled:opacity-60"
                  disabled={busy}
                  onClick={() => onDecide("approve", "")}
                  data-testid="market-seller-approve"
                >
                  {busy ? t("Signing…") : t("Approve")}
                </button>
              ) : null}
              {a.status !== "rejected" ? (
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() => setRefusing(true)}
                  data-testid="market-seller-reject"
                >
                  {a.status === "approved" ? t("Suspend") : t("Reject")}
                </button>
              ) : null}
            </>
          )}
        </div>
      </Panel>
    </li>
  );
}

const Sellers: NextPageWithLayout = () => {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const { sendMessage } = useInBoxContext();
  const market = useMarketClient();
  const [approvals, setApprovals] = useState<SellerApproval[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const res = await market.sellerApprovals();
    if (res.ok) setApprovals(res.data);
    else setError(res.reason);
  }, [market]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    (async () => {
      const c = await market.connect();
      if (!alive) return;
      if (!c.ok) return setError(c.reason);
      await refresh();
    })();
    return () => {
      alive = false;
    };
  }, [user, market, refresh]);

  const decide = async (a: SellerApproval, decision: SellerDecision["decision"], reason: string) => {
    setBusy(a.person_id);
    setError(null);
    const res = await market.decideSellerApproval({ person_id: a.person_id, revision: a.revision, decision, reason });
    if (res.ok)
      await sendMarketNotice(
        sendMessage,
        sellerDecisionNotice({
          actorName: user?.name ?? "",
          personId: a.person_id,
          approved: decision === "approve",
          reason,
        }),
        user?.ulid
      );
    else setError(res.reason);
    await refresh();
    setBusy(null);
  };

  const pending = (approvals ?? []).filter(a => a.status === "pending");
  const others = (approvals ?? []).filter(a => a.status !== "pending");
  const list = (rows: SellerApproval[]) => (
    <ul className="m-0 p-0 list-none flex flex-col gap-3">
      {rows.map(a => (
        <SellerRow
          key={`${a.person_id}:${a.revision}`}
          approval={a}
          busy={busy === a.person_id}
          onDecide={(decision, reason) => decide(a, decision, reason)}
        />
      ))}
    </ul>
  );

  return (
    <div className="bg-ifr-profile min-h-full">
      <MarketHero
        eyebrow={t("Marketplace")}
        title={t("Sellers")}
        description={t("Approve who can sell on Interfacer. Each answer is signed with your key.")}
      />
      <div className={`${MARKET_CONTAINER} pt-8 pb-20 flex flex-col gap-6`}>
        {!user ? (
          <MarketNotice
            title={t("Sign in to continue")}
            testid="market-login-required"
            action={
              <Link href="/sign_in">
                <a className="font-semibold">{t("Sign in")}</a>
              </Link>
            }
          />
        ) : error === "seller_admin_required" ? (
          <MarketNotice title={t("Only Interfacer administrators can see this page")} testid="market-admin-required" />
        ) : (
          <>
            {error ? (
              <MarketNotice tone="error" title={t("Something went wrong")} testid="market-error">
                {error === "seller_approval_changed"
                  ? t("This request changed in the meantime. Check it again before you answer.")
                  : error}
              </MarketNotice>
            ) : null}
            {approvals ? (
              <>
                <SectionTitle>{t("Requests to answer")}</SectionTitle>
                {pending.length ? list(pending) : <MarketNotice title={t("No requests waiting")} />}
                {others.length ? (
                  <>
                    <SectionTitle>{t("Already answered")}</SectionTitle>
                    {list(others)}
                  </>
                ) : null}
              </>
            ) : error ? null : (
              <div className="h-[200px] bg-ifr-surface border border-ifr animate-pulse" />
            )}
          </>
        )}
      </div>
    </div>
  );
};

Sellers.publicPage = true;

export default Sellers;
