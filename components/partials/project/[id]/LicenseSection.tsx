// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Project page, center column: the licenses the project declares, each with
// what it covers and a link to its SPDX text, and who licensed it.

import DetailSection from "components/DetailSection";
import { projectLicenses } from "lib/licenses/projectLicenses";
import { getLicenseById } from "lib/licenses/utils";
import type { EconomicResource } from "lib/types";
import { useTranslation } from "next-i18next";

export default function LicenseSection({ project, color }: { project: Partial<EconomicResource>; color: string }) {
  const { t } = useTranslation("common");
  const meta = (project.metadata || {}) as Record<string, any>;
  const licenses = projectLicenses(project, getLicenseById);
  const licensor = (project as { licensor?: string }).licensor || (meta.licensor as string | undefined);
  if (licenses.length === 0 && !licensor) return null;

  return (
    <DetailSection
      icon={
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z M14 3v5h5 M9 13h6 M9 17h4"
            stroke={color}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      }
      iconBg="bg-ifr-hover"
      title={licenses.length > 1 ? t("Licenses") : t("License")}
      subtitle={licensor ? t("Licensed by {{licensor}}", { licensor }) : t("How you can use, change and share it")}
      collapsible={false}
      sectionId="license"
    >
      <ul className="m-0 p-0 list-none flex flex-col gap-3" data-testid="project-licenses">
        {licenses.map(l => (
          <li
            key={`${l.scope ?? ""}:${l.id}`}
            className="flex flex-col sm:flex-row sm:items-baseline gap-x-4 gap-y-0.5 p-3 bg-ifr-hover rounded-ifr-sm"
          >
            {l.scope ? (
              <span className="sm:w-36 shrink-0 text-ifr-text-secondary" style={{ fontSize: "var(--ifr-fs-sm)" }}>
                {l.scope}
              </span>
            ) : null}
            <span className="min-w-0 break-words" style={{ fontSize: "var(--ifr-fs-md)" }}>
              {l.unknown ? (
                <span className="text-ifr-text-secondary">{t("Not stated by the source")}</span>
              ) : l.url ? (
                <a
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-ifr-text-primary underline decoration-[var(--ifr-border)] underline-offset-[3px] hover:decoration-current"
                >
                  {l.name}
                </a>
              ) : (
                <span className="font-semibold text-ifr-text-primary">{l.id}</span>
              )}
              {l.url ? (
                <span className="ml-2 text-ifr-text-secondary" style={{ fontSize: "var(--ifr-fs-sm)" }}>
                  {l.id}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}
