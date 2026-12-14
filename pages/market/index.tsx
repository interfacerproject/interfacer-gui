// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Kept for old links: the marketplace catalogue is now the catalog itself,
// narrowed to what is on sale. Ready-made → Products on sale; Built on demand
// (?view=build) → Designs a maker can build.

import type { GetServerSidePropsContext } from "next";

export async function getServerSideProps({ query, locale, defaultLocale }: GetServerSidePropsContext) {
  const path = query.view === "build" ? "/designs" : "/products";
  const prefix = locale && locale !== defaultLocale ? `/${locale}` : "";
  return { redirect: { destination: `${prefix}${path}?sale=on`, permanent: false } };
}

export default function Redirect() {
  return null;
}
