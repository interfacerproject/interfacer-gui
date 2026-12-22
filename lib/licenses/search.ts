// SPDX-License-Identifier: AGPL-3.0-or-later

export interface LicenseOption {
  value: string;
  label: string;
}

/** The licences whose name contains what was typed, taken as plain text: "(" and "+" are characters like the others. */
export function searchLicenses<T extends LicenseOption>(options: Array<T>, text: string): Array<T> {
  const typed = text.toLowerCase();
  return options.filter(option => option.label.toLowerCase().includes(typed));
}

/** The licence with exactly this id: "GPL-3.0-only" is also part of "AGPL-3.0-only". */
export function findLicense<T extends LicenseOption>(options: Array<T>, id: string): T | undefined {
  return options.find(option => option.value === id);
}
