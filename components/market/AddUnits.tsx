// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The owner made more pieces of a product: record them in Interfacer, so they
// can be put on sale. A produce event of N units on the product, signed with
// the owner's key (only its owner and custodian may do it). It changes what
// the owner holds, not what is on sale: that stays the stock editor's job.

import { useState } from "react";
import { useTranslation } from "next-i18next";
import { addUnitsRefusal, unitCount } from "lib/market/format";
import UnitStepper, { MAX_UNITS } from "./UnitStepper";
import { secondaryButton } from "./ui";

export default function AddUnits({
  addUnits,
  onAdded,
}: {
  addUnits: (units: number) => Promise<{ onhand: number }>;
  onAdded: (onhand: number) => void;
}) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const n = unitCount(value, 1, MAX_UNITS);

  const submit = async () => {
    if (n === null) return;
    setBusy(true);
    setMessage(null);
    try {
      const { onhand } = await addUnits(n);
      setOpen(false);
      setValue("1");
      setMessage(t("You now hold {{count}}.", { count: onhand }));
      onAdded(onhand);
    } catch (e) {
      setMessage(addUnitsRefusal(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="market-add-units">
      {open ? (
        <div className="flex flex-wrap items-end gap-2.5">
          <UnitStepper
            label={t("New units made")}
            value={value}
            onChange={setValue}
            min={1}
            max={MAX_UNITS}
            disabled={busy}
            testid="market-add-units-count"
          />
          <button
            type="button"
            className={secondaryButton + " h-10"}
            disabled={busy || n === null}
            onClick={submit}
            data-testid="market-add-units-submit"
          >
            {busy ? t("Signing…") : t("Add to what I hold")}
          </button>
          <button
            type="button"
            className="h-10 px-1 bg-transparent text-[13px] font-semibold underline disabled:opacity-60"
            disabled={busy}
            onClick={() => setOpen(false)}
          >
            {t("Cancel")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="self-start p-0 bg-transparent text-[13px] font-semibold underline"
          onClick={() => {
            setOpen(true);
            setMessage(null);
          }}
          data-testid="market-add-units-open"
        >
          {t("I made more units")}
        </button>
      )}
      {open && n === null ? (
        <p className="m-0 text-[13px]" style={{ color: "#c2410c" }} role="status">
          {t("Enter a whole number from 1 to {{count}}.", { count: MAX_UNITS })}
        </p>
      ) : null}
      {message ? (
        <p className="m-0 text-[13px]" role="status" data-testid="market-add-units-message">
          {message}
        </p>
      ) : null}
    </div>
  );
}
