// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// A count of units: − / + buttons around a number a person can also type.
// Used by sellers (units on sale) and buyers (units to buy).

import { useId } from "react";
import { useTranslation } from "next-i18next";
import { unitCount } from "lib/market/format";

// The most units one listing can have on sale (medusa MAX_AVAILABLE).
export const MAX_UNITS = 10_000;

export default function UnitStepper({
  label,
  value,
  onChange,
  min = 0,
  max = MAX_UNITS,
  disabled,
  testid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  testid: string;
}) {
  const { t } = useTranslation("common");
  // The label names the number field. Wrapping the buttons in it would make a
  // click on the label press "−", its first labelable child (#973).
  const inputId = useId();
  const n = unitCount(value, min, max);
  const step = (delta: number) => {
    const base = unitCount(value, 0) ?? min;
    onChange(String(Math.min(max, Math.max(min, base + delta))));
  };
  const button =
    "w-10 h-10 shrink-0 rounded-[6px] border border-ifr bg-ifr-surface text-[18px] leading-none font-semibold disabled:opacity-40";
  return (
    <div className="flex flex-col gap-1 text-[12px] font-semibold text-[#3d4250]">
      <label htmlFor={inputId}>{label}</label>
      <span className="flex items-center gap-1.5">
        <button
          type="button"
          className={button}
          aria-label={t("One less")}
          disabled={disabled || (n ?? min) <= min}
          onClick={() => step(-1)}
          data-testid={`${testid}-less`}
        >
          {"\u2212"}
        </button>
        <input
          id={inputId}
          className="h-10 w-[72px] px-2 rounded-[6px] border bg-ifr-surface text-[15px] font-normal text-center"
          style={{ borderColor: n === null ? "#c2410c" : undefined }}
          inputMode="numeric"
          aria-invalid={n === null}
          value={value}
          disabled={disabled}
          onChange={e => onChange(e.target.value)}
          data-testid={testid}
        />
        <button
          type="button"
          className={button}
          aria-label={t("One more")}
          disabled={disabled || (n ?? min) >= max}
          onClick={() => step(1)}
          data-testid={`${testid}-more`}
        >
          {"+"}
        </button>
      </span>
    </div>
  );
}
