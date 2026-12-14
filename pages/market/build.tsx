// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Kept for old links: the build journey starts from the designs a maker can build.

import type { GetServerSidePropsContext } from "next";

export async function getServerSideProps({ locale, defaultLocale }: GetServerSidePropsContext) {
  const prefix = locale && locale !== defaultLocale ? `/${locale}` : "";
  return { redirect: { destination: `${prefix}/designs?sale=on`, permanent: false } };
}

export default function Redirect() {
  return null;
}
