// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Selling needs an Interfacer administrator's approval: the person asks here,
// signing with their wallet, and sees where their request stands. Medusa
// enforces it; this panel only explains it.

import { useState } from "react";
import { useTranslation } from "next-i18next";
import { useAuth } from "hooks/useAuth";
import { useInBoxContext } from "hooks/useInBox";
import type { MarketClient } from "lib/market/client";
import { sellerRequestNotice, sendMarketNotice } from "lib/market/notify";
import type { SellerApprovalView } from "lib/market/types";
import { Panel, StatusChip, heading, primaryButton } from "components/market/ui";

export function sellingBlocked(approval: SellerApprovalView | null): boolean {
  return !!approval?.required && approval.status !== "approved";
}

export default function SellerApprovalPanel({
  client,
  approval,
  onChange,
}: {
  client: MarketClient;
  approval: SellerApprovalView;
  onChange: (approval: SellerApprovalView) => void;
}) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const { sendMessage } = useInBoxContext();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { status, note } = approval;

  const ask = async () => {
    setBusy(true);
    setError(null);
    const res = await client.requestSellerApproval(message.trim());
    setBusy(false);
    if (!res.ok) return setError(res.reason);
    onChange(res.data);
    if (res.data.created)
      await sendMarketNotice(
        sendMessage,
        sellerRequestNotice({ actorName: user?.name ?? "", admins: res.data.admins }),
        user?.ulid
      );
  };

  return (
    <Panel className="p-5 flex flex-col gap-3 text-[14px]">
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="market-seller-approval">
        <h2 className="m-0 text-[19px]" style={heading}>
          {status === "pending"
            ? t("Your request to sell is waiting for approval")
            : status === "rejected"
            ? t("You can't sell at the moment")
            : t("Ask to become a seller")}
        </h2>
        {status === "pending" ? (
          <StatusChip tone="amber" testid="market-seller-status">
            {t("Waiting for approval")}
          </StatusChip>
        ) : status === "rejected" ? (
          <StatusChip tone="red" testid="market-seller-status">
            {t("Not approved")}
          </StatusChip>
        ) : null}
      </div>
      <p className="m-0 text-ifr-text-secondary">
        {status === "pending"
          ? t("An Interfacer administrator will review it. You'll get a notification with the answer.")
          : t("An Interfacer administrator approves sellers before they can put services or products on sale.")}
      </p>
      {note ? (
        <p className="m-0 whitespace-pre-line break-words" data-testid="market-seller-note">
          <strong>{status === "rejected" ? t("Reason:") : t("Your message:")}</strong> {note}
        </p>
      ) : null}
      {status !== "pending" ? (
        <>
          <label className="flex flex-col gap-1 font-semibold text-[13px]">
            {t("What do you want to sell? (optional)")}
            <textarea
              className="px-2 py-2 rounded-[6px] border border-ifr bg-ifr-surface font-normal text-[14px]"
              rows={3}
              maxLength={1000}
              value={message}
              onChange={e => setMessage(e.target.value)}
              data-testid="market-seller-message"
            />
          </label>
          <div>
            <button
              type="button"
              className={primaryButton}
              disabled={busy}
              onClick={ask}
              data-testid="market-seller-ask"
            >
              {busy ? t("Signing…") : status === "rejected" ? t("Ask again") : t("Ask for approval")}
            </button>
          </div>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-[13px]" style={{ color: "#9a1f16" }}>
          {t("Something went wrong ({{reason}}).", { reason: error })}
        </p>
      ) : null}
    </Panel>
  );
}
