// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2023 Dyne.org foundation <foundation@dyne.org>.

import CatalogLayout, { HeroStatCard } from "components/CatalogLayout";
import { useTranslation } from "next-i18next";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { useCallback, useState } from "react";
import useFilters from "../hooks/useFilters";
import { useCatalogSale } from "../hooks/useCatalogSale";
import { NextPageWithLayout } from "./_app";

export async function getStaticProps({ locale }: any) {
  return {
    props: {
      publicPage: true,
      ...(await serverSideTranslations(locale, ["common", "productsProps"])),
    },
  };
}

const Products: NextPageWithLayout = () => {
  const { t } = useTranslation("common");
  const { productId, specsLoading } = useFilters();
  const sale = useCatalogSale("product");
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [manufacturerCount, setManufacturerCount] = useState<number | null>(null);

  const handleDataLoaded = useCallback(
    ({
      totalCount,
      distinctPrimaryAccountableCount,
    }: {
      totalCount: number;
      distinctPrimaryAccountableCount: number;
      loading: boolean;
    }) => {
      setTotalCount(totalCount);
      setManufacturerCount(distinctPrimaryAccountableCount);
    },
    []
  );

  const filter = {
    conformsTo: productId ? [productId] : undefined,
    notCustodian: [process.env.NEXT_PUBLIC_LOSH_ID!],
    ...sale.filter,
  };

  return (
    <CatalogLayout
      variant="products"
      hero={{
        eyebrow: t("Find a physical product"),
        title: t("Products made from open designs"),
        description: t("Explore physical implementations of open designs, see who makes them and how to get one."),
        stats: (
          <>
            <HeroStatCard value={totalCount ?? "—"} label={t("Total Products")} />
            {sale.enabled && <HeroStatCard value={sale.onSaleCount ?? "—"} label={t("On sale")} />}
            <HeroStatCard value={manufacturerCount ?? "—"} label={t("Manufacturers")} />
          </>
        ),
      }}
      searchPlaceholder={t("Search products, manufacturers, materials...")}
      filter={filter}
      filterReady={!!productId && sale.ready}
      forceEmpty={sale.empty}
      emptyHeading={sale.mode === "on" ? t("Nothing on sale yet") : undefined}
      cardOffer={sale.cardOffer}
      onDataLoaded={handleDataLoaded}
    />
  );
};

Products.publicPage = true;

export default Products;
