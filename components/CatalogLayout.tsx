// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2022-2023 Dyne.org foundation <foundation@dyne.org>.

import { useQuery } from "lib/apollo-compat";
import { AdjustmentsIcon, SearchIcon } from "@heroicons/react/outline";
import CatalogFilterSidebar, { CatalogVariant } from "components/CatalogFilterSidebar";
import EmptyState from "components/EmptyState";
import ProductCardSkeleton from "components/ProductCardSkeleton";
import ProjectCardNew from "components/ProjectCardNew";
import ToolbarDropdown from "components/ToolbarDropdown";
import useLoadMore from "hooks/useLoadMore";
import { FETCH_RESOURCES } from "lib/QueryAndMutation";
import {
  EconomicResource,
  EconomicResourceFilterParams,
  EconomicResourceSortField,
  EconomicResourceSortInput,
  FetchInventoryQuery,
  SortDirection,
} from "lib/types";
import { useTranslation } from "next-i18next";
import { useRouter } from "next/router";
import { useIsDesktop } from "hooks/useMediaQuery";
import React, { ReactNode, useState } from "react";

interface CatalogHeroProps {
  eyebrow: string;
  title: string;
  description: string;
  stats: ReactNode;
}

interface CatalogLayoutProps {
  /** Drives the filter sidebar. Optional — omit it together with `showFilters={false}`. */
  variant?: CatalogVariant;
  hero: CatalogHeroProps;
  searchPlaceholder: string;
  filter: EconomicResourceFilterParams;
  sortOptions?: string[];
  /** Catalogs whose facets do not apply (e.g. the LOSH library) drop the sidebar and its toggle. */
  showFilters?: boolean;
  /**
   * Catalogs keyed on something other than `conformsTo` supply their own readiness
   * flag, so results are not held back waiting for project specs to load.
   */
  filterReady?: boolean;
  /** Overrides where a card links to. Defaults to the project detail page. */
  cardHref?: (project: EconomicResource) => string;
  emptyHeading?: string;
  /**
   * The filters already rule everything out (e.g. "on sale" with nothing on
   * sale): show the empty state without asking the catalog.
   */
  forceEmpty?: boolean;
  /** The marketplace line for a card, when that resource is on sale. */
  cardOffer?: (project: EconomicResource) => ReactNode;
  onDataLoaded?: (data: { totalCount: number; distinctPrimaryAccountableCount: number; loading: boolean }) => void;
}

const SORT_OPTIONS_DEFAULT = ["Latest", "A\u2013Z", "Z\u2013A"];

export default function CatalogLayout({
  variant,
  hero,
  searchPlaceholder,
  filter,
  sortOptions = SORT_OPTIONS_DEFAULT,
  showFilters = true,
  filterReady,
  cardHref,
  emptyHeading,
  forceEmpty = false,
  cardOffer,
  onDataLoaded,
}: CatalogLayoutProps) {
  const { t } = useTranslation("common");
  const router = useRouter();
  const isDesktop = useIsDesktop();
  // The filter panel starts open as a desktop column but closed as a mobile
  // drawer — an overlay that covers the results on arrival would be hostile.
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [drawerCollapsed, setDrawerCollapsed] = useState(true);
  const sidebarCollapsed = isDesktop ? desktopCollapsed : drawerCollapsed;
  const toggleSidebar = () => (isDesktop ? setDesktopCollapsed(v => !v) : setDrawerCollapsed(v => !v));
  const [searchQuery, setSearchQuery] = useState((router.query.q as string) || "");

  const sortBy = (router.query.sort as string) || "Latest";
  const showFilter = (router.query.show as string) || "All";

  const handleSortChange = (value: string) => {
    const query = { ...router.query, sort: value };
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true });
  };

  const handleShowChange = (value: string) => {
    const query = { ...router.query, show: value };
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true });
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const query = { ...router.query };
    if (searchQuery.trim()) {
      query.q = searchQuery.trim();
    } else {
      delete query.q;
    }
    router.push({ pathname: router.pathname, query }, undefined, { shallow: true });
  };

  // Apply search + tag + geo filters from URL
  const tagsParam = router.query.tags as string | undefined;
  const tagsList = tagsParam ? tagsParam.split(",").map(t => encodeURI(t)) : undefined;

  const nearLat = router.query.nearLat as string | undefined;
  const nearLong = router.query.nearLong as string | undefined;
  const nearDistanceKm = router.query.nearDistanceKm as string | undefined;

  const effectiveFilter: EconomicResourceFilterParams = {
    ...filter,
    ...(router.query.q && { name: router.query.q as string }),
    ...(tagsList && tagsList.length > 0 && { classifiedAs: tagsList }),
    ...(nearLat && nearLong && nearDistanceKm && { nearLat, nearLong, nearDistanceKm }),
  };

  const dataQueryIdentifier = "economicResources";
  const isFilterReady = filterReady ?? !!effectiveFilter.conformsTo?.length;

  // Map UI sort label to GraphQL orderBy input
  const SORT_MAP: Record<string, EconomicResourceSortInput> = {
    Latest: { field: EconomicResourceSortField.CreatedAt, direction: SortDirection.Desc },
    Oldest: { field: EconomicResourceSortField.CreatedAt, direction: SortDirection.Asc },
    "A\u2013Z": { field: EconomicResourceSortField.Name, direction: SortDirection.Asc },
    "Z\u2013A": { field: EconomicResourceSortField.Name, direction: SortDirection.Desc },
  };
  const orderBy = SORT_MAP[sortBy] || undefined;

  const { loading, data, fetchMore, refetch, variables, error } = useQuery<FetchInventoryQuery>(FETCH_RESOURCES, {
    variables: { last: 12, filter: effectiveFilter, orderBy },
    skip: !isFilterReady || forceEmpty,
  });

  const { loadMore, showEmptyState, items, getHasNextPage } = useLoadMore({
    fetchMore,
    refetch,
    variables,
    data,
    dataQueryIdentifier,
  });

  // Treat "waiting for filter" as loading to avoid premature empty state
  // A skipped query keeps the last result around: a forced-empty view must not show it.
  const isLoading = !forceEmpty && (loading || !isFilterReady);
  const projects = forceEmpty ? [] : items;
  const totalCount = forceEmpty ? 0 : data?.economicResources?.pageInfo?.totalCount || 0;
  const distinctPrimaryAccountableCount = forceEmpty
    ? 0
    : data?.economicResources?.pageInfo?.distinctPrimaryAccountableCount || 0;
  const hasNext = !forceEmpty && !!getHasNextPage;

  // Notify parent of data changes
  React.useEffect(() => {
    if (onDataLoaded && (forceEmpty || data?.economicResources?.pageInfo)) {
      onDataLoaded({ totalCount, distinctPrimaryAccountableCount, loading: isLoading });
    }
  }, [data, forceEmpty, isLoading, onDataLoaded, totalCount, distinctPrimaryAccountableCount]);

  return (
    <div className="flex flex-1 items-start min-w-0">
      {/* Filter Sidebar — inline column on desktop, overlay drawer below `lg` */}
      {showFilters && variant && (
        <CatalogFilterSidebar
          variant={variant}
          collapsed={sidebarCollapsed}
          onToggle={toggleSidebar}
          asDrawer={!isDesktop}
        />
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col overflow-y-auto">
        {/* Hero Section — DTEC prototype "CatalogHeader" (nodes 1050:26375 / 26365 / 26385) */}
        <div className="bg-ifr-dark border-b border-ifr">
          <div className="p-6 md:p-10">
            <div className="flex flex-col lg:flex-row lg:items-center gap-5 lg:gap-6">
              {/* Left: Eyebrow + Title + Description */}
              <div className="flex-1 min-w-0 flex flex-col gap-[5px]">
                <p
                  className="m-0 uppercase text-ifr-yellow text-[16px] leading-[26px] md:text-[18px] md:leading-[30px]"
                  style={{ fontFamily: "var(--ifr-font-heading)", fontWeight: 500 }}
                >
                  {hero.eyebrow}
                </p>
                <h1
                  className="m-0 text-ifr-text-inverse text-[28px] leading-[36px] md:text-[36px] md:leading-[44px]"
                  style={{ fontFamily: "var(--ifr-font-heading)", fontWeight: 700 }}
                >
                  {hero.title}
                </h1>
                <p
                  className="m-0 max-w-[640px] text-ifr-text-inverse-secondary text-[16px] leading-[24px] md:text-[18px] md:leading-[27px]"
                  style={{ fontFamily: "var(--ifr-font-body)" }}
                >
                  {hero.description}
                </p>
              </div>

              {/* Right: Stats — wrap rather than overflow on narrow screens */}
              <div className="flex flex-wrap gap-[10px] md:gap-[15px] lg:shrink-0">{hero.stats}</div>
            </div>
          </div>
        </div>

        {/* Search & Sort Bar */}
        <div className="bg-ifr-surface border-b border-ifr px-4 md:px-6 py-4 md:py-5">
          <div className="flex flex-wrap items-center justify-between gap-3 md:gap-6">
            {/* Filters toggle */}
            {showFilters && variant && (
              <button
                type="button"
                onClick={toggleSidebar}
                className={`order-1 flex items-center gap-[8px] px-3 shrink-0 border transition-colors cursor-pointer ${
                  !sidebarCollapsed
                    ? "bg-ifr-hover border-ifr text-ifr-text-primary"
                    : "bg-ifr-surface border-transparent text-ifr-text-secondary hover:border-ifr hover:text-ifr-text-primary"
                }`}
                style={{ height: "var(--ifr-control-height)", borderRadius: "var(--ifr-radius-sm)" }}
                aria-label={sidebarCollapsed ? t("Show filters") : t("Hide filters")}
              >
                <AdjustmentsIcon className="w-4 h-4" />
                <span
                  style={{
                    fontFamily: "var(--ifr-font-body)",
                    fontSize: "var(--ifr-fs-base)",
                    fontWeight: "var(--ifr-fw-medium)",
                    lineHeight: "21px",
                  }}
                >
                  {t("Filters")}
                </span>
              </button>
            )}

            {/* Search — drops to its own full-width row once the toolbar runs out of space */}
            <form
              onSubmit={handleSearch}
              className={`${
                showFilters && variant ? "order-3" : "order-1"
              } md:order-2 w-full md:w-auto md:flex-1 max-w-[845px] relative`}
            >
              <div className="bg-ifr-search border border-ifr rounded-full px-4 py-2.5 md:py-3 flex items-center gap-3">
                <SearchIcon className="w-5 h-5 shrink-0 text-ifr-text-secondary" />
                <input
                  type="search"
                  placeholder={searchPlaceholder}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent text-ifr-text-primary placeholder:text-ifr-text-muted outline-none"
                  style={{ fontFamily: "var(--ifr-font-body)", lineHeight: "21px" }}
                />
              </div>
            </form>

            {/* Sort */}
            <div className="order-2 md:order-3 flex items-center gap-3 shrink-0">
              <ToolbarDropdown
                label={t("Sort by")}
                value={sortBy}
                options={sortOptions}
                onChange={handleSortChange}
                getOptionLabel={o => t(o)}
              />
            </div>
          </div>
        </div>

        {/* Results */}
        <div className="bg-ifr-results flex-1 p-4 md:p-6">
          {/* Results count */}
          <p
            className="text-ifr-text-secondary"
            style={{
              fontFamily: "var(--ifr-font-body)",
              fontSize: "var(--ifr-fs-base)",
              lineHeight: "21px",
              marginBottom: "24px",
            }}
          >
            {t("Showing") + " "}
            <span className="text-ifr-text-primary" style={{ fontWeight: "var(--ifr-fw-medium)" }}>
              {isLoading ? "..." : projects?.length ?? 0}
            </span>
            {" " + t("results")}
          </p>

          {/* Loading skeleton */}
          {isLoading && !data && (
            <div
              className="grid justify-center"
              style={{
                gridTemplateColumns: "repeat(auto-fill, var(--ifr-card-track))",
                gap: "var(--ifr-grid-gap)",
              }}
            >
              {Array.from({ length: 6 }).map((_, i) => (
                <ProductCardSkeleton key={i} />
              ))}
            </div>
          )}

          {/* Error state */}
          {error && !forceEmpty && (
            <div className="bg-ifr-surface rounded-ifr-lg p-8 text-center border border-ifr">
              <h3
                className="text-lg font-medium text-ifr-text-primary mb-2"
                style={{ fontFamily: "var(--ifr-font-heading)" }}
              >
                {t("Error loading projects")}
              </h3>
              <p className="text-sm text-ifr-text-secondary mb-4">{error.message}</p>
              <button
                type="button"
                onClick={() => refetch()}
                className="inline-flex items-center px-4 py-2 text-sm font-medium text-white rounded-ifr-md"
                style={{ backgroundColor: "var(--ifr-green)" }}
              >
                {t("Try Again")}
              </button>
            </div>
          )}

          {/* Empty state */}
          {!isLoading && (forceEmpty || (!error && (showEmptyState || !projects?.length))) && (
            <EmptyState heading={emptyHeading || t("No projects match your filters")} />
          )}

          {/* Cards Grid */}
          {projects && projects.length > 0 && (
            <>
              <div
                className="grid justify-center"
                style={{
                  gridTemplateColumns: "repeat(auto-fill, var(--ifr-card-track))",
                  gap: "var(--ifr-grid-gap)",
                }}
              >
                {projects.map(({ node }: { node: EconomicResource }) => (
                  <ProjectCardNew key={node.id} project={node} href={cardHref?.(node)} offer={cardOffer?.(node)} />
                ))}
              </div>

              {/* Load more */}
              {hasNext && (
                <div className="flex justify-center mt-8">
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={isLoading}
                    className="px-6 py-2.5 border border-ifr rounded-ifr-md text-ifr-text-primary hover:bg-ifr-hover transition-colors"
                    style={{
                      fontFamily: "var(--ifr-font-body)",
                      fontSize: "var(--ifr-fs-base)",
                      fontWeight: "var(--ifr-fw-medium)",
                    }}
                  >
                    {isLoading ? t("Loading...") : t("Load more")}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Reusable stat card for hero sections — translucent, tuned to sit on --ifr-bg-dark */
export function HeroStatCard({ value, label }: { icon?: ReactNode; value: string | number; label: string }) {
  return (
    <div
      className="flex flex-col justify-center flex-1 lg:flex-none"
      style={{
        // Two cards still fit side by side on a 320px screen; wider viewports
        // settle back to the fixed prototype width.
        flexBasis: 130,
        minWidth: 130,
        maxWidth: 140,
        height: 56,
        padding: "10px 14px",
        borderRadius: "6px",
        background: "rgba(255, 255, 255, 0.08)",
        border: "1px solid rgba(255, 255, 255, 0.18)",
      }}
    >
      <span
        style={{
          fontFamily: "var(--ifr-font-body)",
          fontSize: 16,
          fontWeight: 700,
          color: "var(--ifr-text-inverse)",
          lineHeight: "1.2",
        }}
      >
        {value}
      </span>
      <span
        style={{
          fontFamily: "var(--ifr-font-body)",
          fontSize: 12,
          fontWeight: 400,
          color: "var(--ifr-text-inverse-secondary)",
          lineHeight: "1.2",
        }}
      >
        {label}
      </span>
    </div>
  );
}

/** Stat icon wrapper for consistent sizing/coloring */
export function StatIcon({ children, bgColor }: { children: ReactNode; bgColor: string }) {
  return (
    <div className="rounded-md w-9 h-9 flex items-center justify-center" style={{ backgroundColor: bgColor }}>
      {children}
    </div>
  );
}
