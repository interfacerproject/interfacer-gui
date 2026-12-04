// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// The licenses a project declares, for its page: every scoped license from
// metadata.licenses (hardware, software, documentation, …) and the main
// project.license when it is not already among them. Known SPDX ids get
// their full name and a link to spdx.org; anything else is shown as written.

export interface ProjectLicense {
  /** What it covers, as the author wrote it ("Hardware", "Software", …). */
  scope?: string;
  id: string;
  /** Full name, when the id is a known SPDX license. */
  name?: string;
  /** spdx.org page, when the id is a known SPDX license. */
  url?: string;
  /** NOASSERTION: the source did not say (LOSH imports). */
  unknown?: boolean;
}

type Lookup = (id: string) => { name: string; licenseId: string } | undefined;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function projectLicenses(
  project: { license?: unknown; metadata?: { licenses?: unknown } | null },
  lookup: Lookup
): ProjectLicense[] {
  const out: ProjectLicense[] = [];
  const add = (rawId: unknown, rawScope?: unknown) => {
    const id = str(rawId);
    if (!id) return;
    const scope = str(rawScope) || undefined;
    if (out.some(l => l.id === id && (l.scope === scope || !scope))) return;
    if (id === "NOASSERTION") return void out.push({ id, scope, unknown: true });
    const known = lookup(id);
    out.push(
      known
        ? { id, scope, name: known.name, url: `https://spdx.org/licenses/${encodeURIComponent(known.licenseId)}.html` }
        : { id, scope }
    );
  };
  const scoped = project.metadata?.licenses;
  if (Array.isArray(scoped)) for (const l of scoped) if (l && typeof l === "object") add(l.licenseId, l.scope);
  add(project.license);
  return out;
}
