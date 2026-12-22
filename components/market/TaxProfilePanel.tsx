// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The seller's VAT registration and the one VAT rate their prices include
// (#1008), signed by them. With it, a business in another EU country pays the
// net price (reverse charge); everyone else sees the VAT the price includes.

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "next-i18next";
import type { MarketClient } from "lib/market/client";
import type { TaxProfileView } from "lib/market/types";
import { normalizeVat, vatProblem } from "lib/market/vat";
import { percentToBps, rateLabel, ratePresets } from "lib/market/vat-summary";
import { Panel, StatusChip, heading, mono, secondaryButton } from "components/market/ui";

const input = "h-10 px-2 rounded-[6px] border border-ifr bg-ifr-surface font-normal";

export function TaxProfilePanel({ client }: { client: MarketClient }) {
  const { t } = useTranslation("common");
  const [view, setView] = useState<TaxProfileView | null>(null);
  const [editing, setEditing] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [vat, setVat] = useState("");
  const [rate, setRate] = useState<string>("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await client.taxProfile();
    if (!res.ok) return setError(res.reason);
    setView(res.data);
    const p = res.data.profile;
    setRegistered(!!p?.vat_registered);
    setVat(p?.vat_number ?? "");
    setRate(p?.vat_rate_bps ? String(p.vat_rate_bps) : "");
    setEditing(!p);
  }, [client]);
  useEffect(() => {
    load();
  }, [load]);

  if (!view) return null;
  const p = view.profile;
  const presets = ratePresets(vat);
  const bps = rate === "other" ? percentToBps(other) : rate ? Number(rate) : null;

  const save = async () => {
    setError(null);
    const number = normalizeVat(vat, "");
    if (registered && vatProblem(number, number.slice(0, 2).toLowerCase())) return setError("vat_number_invalid");
    if (registered && !bps) return setError("vat_rate_invalid");
    setBusy(true);
    const res = await client.saveTaxProfile({
      vat_registered: registered,
      vat_number: registered ? number : null,
      vat_rate_bps: registered ? bps : null,
    });
    setBusy(false);
    if (!res.ok) return setError(res.reason);
    setView(res.data);
    setEditing(false);
  };

  const summary = p ? (
    p.vat_registered ? (
      <p className="m-0" data-testid="market-tax-summary">
        {t("VAT number:")} <span style={mono}>{p.vat_number}</span>
        <span className="block">{t("prices include {{rate}} VAT", { rate: rateLabel(p.vat_rate_bps ?? 0) })}</span>
        {p.vies?.valid === false ? (
          <span className="block mt-1" style={{ color: "#7a5900" }}>
            {t("VIES does not confirm this number: buyers in other EU countries pay VAT until it does.")}
          </span>
        ) : null}
      </p>
    ) : (
      <p className="m-0" data-testid="market-tax-summary">
        {t("Not VAT-registered: your prices carry no VAT.")}
      </p>
    )
  ) : null;

  return (
    <Panel>
      <div className="px-[18px] py-4 flex justify-between items-baseline gap-2 border-b border-[#e3e4e6]">
        <h2 className="m-0 text-[17px]" style={heading}>
          {t("VAT")}
        </h2>
        <StatusChip tone={p ? "green" : "amber"} testid="market-tax-status">
          {p ? (p.vat_registered ? t("VAT-registered") : t("No VAT")) : t("Not set up")}
        </StatusChip>
      </div>
      <div className="px-[18px] py-4 flex flex-col gap-3 text-[14px]" data-testid="market-tax-profile">
        <p className="m-0 text-ifr-text-secondary">
          {t(
            "If you are VAT-registered, your prices include VAT. Businesses in another EU country then pay the price without VAT (reverse charge) and you invoice them without VAT."
          )}
        </p>
        {!editing ? (
          <>
            {summary}
            <div>
              <button type="button" className={secondaryButton} onClick={() => setEditing(true)}>
                {t("Change")}
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="flex gap-2 items-center font-semibold">
              <input
                type="checkbox"
                checked={registered}
                onChange={e => setRegistered(e.target.checked)}
                data-testid="market-tax-registered"
              />
              {t("I'm VAT-registered")}
            </label>
            {registered ? (
              <>
                <label className="flex flex-col gap-1 font-semibold text-[13px]">
                  {t("Your VAT number, with its country code")}
                  <input
                    className={input}
                    style={mono}
                    value={vat}
                    placeholder="IT…"
                    spellCheck={false}
                    autoComplete="off"
                    onChange={e => setVat(e.target.value)}
                    onBlur={() => setVat(normalizeVat(vat, ""))}
                    data-testid="market-tax-vat"
                  />
                </label>
                <label className="flex flex-col gap-1 font-semibold text-[13px]">
                  {t("The VAT rate your prices include")}
                  <select
                    className={input}
                    value={rate}
                    onChange={e => setRate(e.target.value)}
                    data-testid="market-tax-rate"
                  >
                    <option value="">{t("Choose…")}</option>
                    {presets.map(r => (
                      <option key={r} value={String(r)}>
                        {rateLabel(r)}
                      </option>
                    ))}
                    {rate && rate !== "other" && !presets.includes(Number(rate)) ? (
                      <option value={rate}>{rateLabel(Number(rate))}</option>
                    ) : null}
                    <option value="other">{t("Another rate")}</option>
                  </select>
                </label>
                {rate === "other" ? (
                  <label className="flex flex-col gap-1 font-semibold text-[13px]">
                    {t("Rate (%)")}
                    <input
                      className={input}
                      inputMode="decimal"
                      value={other}
                      onChange={e => setOther(e.target.value)}
                      data-testid="market-tax-rate-other"
                    />
                  </label>
                ) : null}
              </>
            ) : null}
            {error ? (
              <p role="alert" className="m-0 text-[13px]" style={{ color: "#9a1f16" }}>
                {error === "vat_number_invalid"
                  ? t("That is not a valid EU VAT number: start with the country code, e.g. IT12345678901.")
                  : error === "vat_rate_invalid"
                  ? t("Choose the VAT rate your prices include (up to 27%).")
                  : t("Something went wrong ({{reason}}).", { reason: error })}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={save}
                className="h-11 px-[18px] rounded-[6px] bg-ifr-green text-white font-semibold disabled:opacity-60"
                data-testid="market-tax-save"
              >
                {busy ? t("Signing…") : t("Sign and save")}
              </button>
              {p ? (
                <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>
                  {t("Cancel")}
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
