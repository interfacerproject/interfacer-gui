// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Checkout for both paths: a ready-made unit (?kind=stock&product=…) or a build
// (?kind=build&design=…&quote=…). The buyer types where it should go, signs
// with their wallet and pays: with Stripe (the Payment Element; the card goes
// to Stripe only), or in the pilot with a test payment where nothing is
// charged. The purchase state is kept per item so a retry, or the return from
// a bank redirect, resumes the same cart, payment and order.

import Link from "next/link";
import { useRouter } from "next/router";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { serverSideTranslations } from "next-i18next/serverSideTranslations";
import { useTranslation } from "next-i18next";
import { NextPageWithLayout } from "../_app";
import { useAuth } from "hooks/useAuth";
import { useInBoxContext } from "hooks/useInBox";
import { useMarketClient } from "hooks/useMarketClient";
import { useMarketResources } from "hooks/useMarketResources";
import type {
  CartVat,
  OfferKind,
  CheckoutAddress,
  JourneyState,
  MatchEntry,
  Requirements,
  ScenePayments,
  ShippingAddress,
  StoreProduct,
} from "lib/market/types";
import type { PaymentConfirmation } from "lib/market/client";
import { mountPayment, resumeConfirmation, type MountedPayment } from "lib/market/stripe";
import { chargedWhen, eur, eurCents, onhandRefusal, processLabel, unitCount } from "lib/market/format";
import { businessBilling, normalizeVat, vatProblem, type BusinessForm } from "lib/market/vat";
import { payableEur, vatSummary } from "lib/market/vat-summary";
import UnitStepper from "components/market/UnitStepper";
import { newOrderNotice, sendMarketNotice } from "lib/market/notify";
import { Avatar, Drawing, MarketNotice, Panel, TypeChip, heading, primaryButton } from "components/market/ui";

export async function getStaticProps({ locale }: { locale: string }) {
  return {
    props: {
      publicPage: true,
      ...(await serverSideTranslations(locale, ["common", "signInProps", "SideBarProps"])),
    },
  };
}

type Item =
  | { kind: "stock"; product: StoreProduct; resourceId: string; sellerId?: string; offer?: OfferKind }
  | { kind: "build"; match: MatchEntry; designId: string; designName: string; requirements: Requirements };

const EMPTY: ShippingAddress = {
  first_name: "",
  last_name: "",
  address_1: "",
  city: "",
  postal_code: "",
  country_code: "it",
  phone: "",
};

const NO_BUSINESS: BusinessForm = {
  company: "",
  vat_number: "",
  same_as_delivery: true,
  billing: { first_name: "", last_name: "", address_1: "", postal_code: "", city: "", country_code: "it" },
};

const COUNTRIES = ["at", "be", "de", "dk", "es", "fi", "fr", "gr", "ie", "it", "nl", "pl", "pt", "se"];

// Medusa refuses a line or an order with more units than are available in its
// own words (it mentions the inventory): one reason for the buyer.
function reasonKey(reason: string): string {
  return /inventory/i.test(reason) ? "not_enough_stock" : reason;
}

// Medusa/Interfacer refusals the buyer can act on, in words.
const REASONS: Record<string, string> = {
  not_enough_stock: "Fewer units are available now. Lower the quantity and try again.",
  self_purchase_forbidden: "You can't buy your own listing.",
  login_required: "Sign in to buy.",
  market_upstream_unreachable: "The marketplace is offline right now. Try again in a moment.",
  build_quote_not_found: "This offer changed. Go back and pick the maker again.",
  interfacer_whole_units_required: "Choose a whole number of units.",
  interfacer_single_line_per_listing_required: "Buy this product once per order.",
  invalid_quantity: "Choose a whole number of units, up to what is available.",
  seller_not_approved: "This seller can't sell on Interfacer at the moment. Nothing was charged.",
  seller_payouts_not_ready:
    "The seller can't receive payments yet, so this can't be bought right now. Nothing was charged.",
  seller_terms_outdated:
    "The seller can't receive payments yet, so this can't be bought right now. Nothing was charged.",
  payment_not_authorized: "Your payment was not confirmed. Nothing was charged.",
  card_declined: "Your card was declined. Nothing was charged.",
  payment_details_invalid: "Check your payment details.",
  stripe_unavailable: "The payment form could not load. Check your connection and try again.",
  // A business buyer's details (#961): checked here and again by the marketplace.
  company_name_required: "Enter the company name.",
  company_name_invalid: "Check the company name: one line, up to 200 characters.",
  vat_number_required: "Enter the company's VAT number.",
  vat_number_invalid:
    "Check the VAT number: it doesn't look like an EU VAT number of the billing country (for example IT12345678901).",
  vat_country_mismatch: "The VAT number must be from the country of the billing address.",
  billing_address_required: "Fill in the billing address.",
};

const VAT_REASONS = ["vat_number_required", "vat_number_invalid", "vat_country_mismatch"];

function journeyKey(item: { kind: string; id: string }) {
  return `market:checkout:${item.kind}:${item.id}`;
}

const Checkout: NextPageWithLayout = () => {
  const { t } = useTranslation("common");
  const router = useRouter();
  const { user } = useAuth();
  const { sendMessage } = useInBoxContext();
  const client = useMarketClient();
  const { kind, product, resource, design, quote, quantity } = router.query as Record<string, string | undefined>;
  // Units of a product to buy (?quantity=, from the product page); 1 if absent.
  const [units, setUnits] = useState("1");
  useEffect(() => {
    if (router.isReady && quantity) setUnits(quantity);
  }, [router.isReady, quantity]);
  const [item, setItem] = useState<Item | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [address, setAddress] = useState<ShippingAddress>(EMPTY);
  // Buying for a company: company name, VAT number, billing address (#961).
  const [business, setBusiness] = useState(false);
  const [company, setCompany] = useState<BusinessForm>(NO_BUSINESS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payments, setPayments] = useState<ScenePayments | null>(null);
  const paymentNode = useRef<HTMLDivElement>(null);
  const [payment, setPayment] = useState<MountedPayment | null>(null);
  const stripe = payments?.provider === "stripe" && !!payments.publishable_key;

  useEffect(() => {
    if (!router.isReady) return;
    let alive = true;
    (async () => {
      const scene = await client.browse();
      if (!alive) return;
      if (!scene.ok) return setLoadError(scene.reason);
      setPayments(scene.data.payments ?? null);
      if (kind === "stock" && product && resource) {
        const products = await client.catalog();
        const p = products.ok ? products.data.find(x => x.id === product) : undefined;
        const listing = scene.data.products.find(x => x.product_id === product);
        if (!alive) return;
        if (!p || !listing) return setLoadError("item_not_found");
        return setItem({
          kind: "stock",
          product: p,
          resourceId: resource,
          sellerId: listing.seller_person_id,
          offer: listing.offer,
        });
      }
      if (kind === "build" && design && quote) {
        const [designs, match] = await Promise.all([client.listDesigns(), client.match(design)]);
        if (!alive) return;
        const d = designs.ok ? designs.data.find(x => x.id === design) : undefined;
        const m = match.ok ? match.data.matches.find(x => x.quote.id === quote) : undefined;
        if (!d || !m) return setLoadError(match.ok ? "build_quote_not_found" : match.reason);
        return setItem({
          kind: "build",
          match: m,
          designId: d.id,
          designName: d.name,
          requirements: d.requirements as Requirements,
        });
      }
      setLoadError("item_not_found");
    })();
    return () => {
      alive = false;
    };
  }, [router.isReady, client, kind, product, resource, design, quote]);

  // Prefill the name from the account once.
  useEffect(() => {
    if (!user?.name) return;
    setAddress(a => {
      if (a.first_name || a.last_name) return a;
      const [first, ...rest] = user.name.split(" ");
      return { ...a, first_name: first ?? "", last_name: rest.join(" ") };
    });
  }, [user?.name]);

  const resourceIds = useMemo(() => (item ? [item.kind === "stock" ? item.resourceId : item.designId] : []), [item]);
  const { resources } = useMarketResources(resourceIds);
  const image = resourceIds[0] ? resources[resourceIds[0]]?.image : null;
  const sellerName = item?.kind === "stock" ? resources[item.resourceId]?.owner?.name : item?.match.service.name;
  // A service sold on its own: booked and performed, not shipped.
  const service = item?.kind === "stock" && item.offer === "service";

  const unitPrice = item?.kind === "stock" ? item.product.variants?.[0]?.calculated_price?.calculated_amount ?? 0 : 0;
  const inStock =
    item?.kind === "stock" ? Math.max(0, Math.floor(item.product.variants?.[0]?.inventory_quantity ?? 0)) : 0;
  const count = item?.kind === "stock" ? unitCount(units, 1, Math.max(inStock, 1)) : 1;
  // Cents, so 3 × 19.95 is 59.85 and not 59.849999…
  const total = item
    ? item.kind === "stock"
      ? Math.round(unitPrice * 100 * (count ?? 1)) / 100
      : item.match.quote.total_price_cents / 100
    : 0;
  const own =
    !!user &&
    !!item &&
    (item.kind === "stock" ? item.sellerId === user.ulid : item.match.service.provider_person_id === user.ulid);

  // The address is fixed once the payment is opened (it is on the cart).
  const field = (key: keyof ShippingAddress) => ({
    disabled: !!session,
    value: address[key] ?? "",
    onChange: (e: { target: { value: string } }) => setAddress(a => ({ ...a, [key]: e.target.value })),
  });

  const target = item ? (item.kind === "stock" ? item.product.variants[0].id : item.match.quote.id) : "";
  const key = item ? journeyKey({ kind: item.kind, id: target }) : "";
  const loadJourney = (): JourneyState => {
    try {
      return JSON.parse(localStorage.getItem(key) || "{}");
    } catch {
      return {};
    }
  };
  const saveJourney = (st: JourneyState) => {
    try {
      localStorage.setItem(key, JSON.stringify(st));
    } catch {
      /* per-browser convenience only */
    }
  };
  // The cart's addresses, or null (and the reason shown) when the business
  // details need fixing. The seller checks the VAT number and invoices.
  const cleanAddress = (): CheckoutAddress | null => {
    const clean: ShippingAddress = { ...address, country_code: address.country_code.toLowerCase() };
    if (!clean.phone) delete clean.phone;
    if (!business) return { ...clean, billing: null };
    const billing = businessBilling(company, clean);
    if ("problem" in billing) {
      setError(billing.problem);
      return null;
    }
    return { ...clean, billing: billing.billing };
  };
  const companyField = (key: "company" | "vat_number") => ({
    disabled: !!session,
    value: company[key],
    onChange: (e: { target: { value: string } }) => setCompany(c => ({ ...c, [key]: e.target.value })),
  });
  const billingField = (key: keyof BusinessForm["billing"]) => ({
    disabled: !!session,
    value: company.billing[key],
    onChange: (e: { target: { value: string } }) =>
      setCompany(c => ({ ...c, billing: { ...c.billing, [key]: e.target.value } })),
  });
  const billingCountry = company.same_as_delivery ? address.country_code : company.billing.country_code;
  // Shown as the marketplace stores it once it is well formed (IT12345678901).
  const tidyVat = () =>
    setCompany(c => {
      const vat = c.vat_number.trim() ? normalizeVat(c.vat_number, billingCountry) : "";
      return vatProblem(vat, billingCountry) ? c : { ...c, vat_number: vat };
    });

  // Stripe, step 1: the server opens the payment on the seller's own Stripe
  // account (with Interfacer's commission); then the form can be shown.
  const [session, setSession] = useState<{ clientSecret: string; stripeAccount: string } | null>(null);
  // The VAT treatment the server applied with the payment (#1008): what is charged.
  const [vat, setVat] = useState<CartVat | null>(null);
  const vatView = vatSummary(vat);
  const payable = payableEur(vat, total);
  const continueToPayment = async () => {
    if (!item) return;
    setBusy(true);
    setError(null);
    const connected = await client.connect();
    if (!connected.ok) {
      setBusy(false);
      return setError(connected.reason);
    }
    const state = loadJourney();
    if (item.kind === "stock") {
      if (count === null) {
        setBusy(false);
        return setError("invalid_quantity");
      }
      state.quantity = count;
    }
    const addresses = cleanAddress();
    if (!addresses) return setBusy(false);
    const res = await client.preparePayment(item.kind, target, state, addresses);
    saveJourney(res.ok ? res.data : state);
    setBusy(false);
    if (!res.ok) return setError(res.reason);
    setSession({ clientSecret: res.data.clientSecret!, stripeAccount: res.data.stripeAccount! });
    setVat(res.data.vat);
  };

  // Stripe, step 2: the Payment Element for that payment.
  useEffect(() => {
    if (!stripe || !session || !paymentNode.current) return;
    let mounted: MountedPayment | null = null;
    let alive = true;
    mountPayment(paymentNode.current, {
      publishableKey: payments!.publishable_key!,
      stripeAccount: session.stripeAccount,
      clientSecret: session.clientSecret,
      locale: router.locale,
    })
      .then(m => {
        if (alive) setPayment((mounted = m));
        else m.destroy();
      })
      .catch(e => setError(e?.reason ?? "stripe_unavailable"));
    return () => {
      alive = false;
      mounted?.destroy();
      setPayment(null);
    };
  }, [stripe, session, payments, router.locale]);

  const runPurchase = async (resume: boolean) => {
    if (!item) return;
    setBusy(true);
    setError(null);
    if (stripe && !resume) {
      if (!payment) {
        setBusy(false);
        return setError("stripe_unavailable");
      }
      try {
        await payment.validate();
      } catch (e: any) {
        setBusy(false);
        return setError(e?.reason ?? "payment_details_invalid");
      }
    }
    await placeOrder(resume);
  };
  const latestRun = useRef(runPurchase);
  latestRun.current = runPurchase;

  // Back from a bank redirect (iDEAL, Bancontact, 3-D Secure pages…): resume.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !stripe || !item || !user || !router.query.payment_intent_client_secret) return;
    resumed.current = true;
    latestRun.current(true);
  }, [stripe, item, user, router.query.payment_intent_client_secret]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (stripe && !session) return continueToPayment();
    await runPurchase(false);
  };

  const placeOrder = async (resume: boolean) => {
    if (!item) return;
    const connected = await client.connect();
    if (!connected.ok) {
      setBusy(false);
      return setError(connected.reason);
    }
    const state = loadJourney();
    // Stripe: the units are fixed with the payment (preparePayment); the manual
    // provider fills the cart here.
    if (item.kind === "stock" && !state.orderId && !state.clientSecret) {
      if (count === null) {
        setBusy(false);
        return setError("invalid_quantity");
      }
      state.quantity = count;
    }
    const wasPaid = !!state.paid; // purchase() mutates state
    let pay: PaymentConfirmation | undefined;
    if (stripe) {
      const back = new URL(window.location.href);
      ["payment_intent", "payment_intent_client_secret", "redirect_status"].forEach(k => back.searchParams.delete(k));
      const confirm = resume
        ? resumeConfirmation(payments!.publishable_key!)
        : (secret: string) => payment!.confirm(secret, back.toString());
      pay = { confirm, save: saveJourney };
    }
    const addresses = cleanAddress();
    if (!addresses) return setBusy(false);
    const res = await client.purchase(item.kind, target, state, addresses, pay);
    saveJourney(res.ok ? res.data : state);
    if (!res.ok) {
      setBusy(false);
      // A refused payment needs a fresh one: back to step 1.
      if (stripe && !state.clientSecret) {
        setSession(null);
        setVat(null);
      }
      return setError(res.reason);
    }
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    // Tell the seller once, when this attempt is the one that placed the order.
    const sellerId = item.kind === "stock" ? item.sellerId : item.match.service.provider_person_id;
    if (!wasPaid && res.data.orderId && sellerId)
      await sendMarketNotice(
        sendMessage,
        newOrderNotice({
          kind: item.kind,
          orderId: res.data.orderId,
          itemId: resourceIds[0],
          itemName: (item.kind === "stock" ? resources[item.resourceId]?.name : item.designName) || item.kind,
          buyerName: user?.name ?? "",
          totalEur: res.data.amountCents != null ? res.data.amountCents / 100 : total,
          sellerId,
          offer: item.kind === "stock" ? item.offer : undefined,
        }),
        user?.ulid
      );
    router.push(`/market/orders/${res.data.orderId}?placed=1`);
  };

  const label = (text: string, required = true) => (
    <span className="text-[13px] font-semibold">
      {text}
      {required ? <span aria-hidden="true">{" *"}</span> : null}
    </span>
  );
  const inputClass = "h-11 px-3 rounded-[6px] border border-ifr bg-ifr-surface text-[15px] font-normal";

  return (
    <div className="bg-ifr-profile min-h-full">
      <div className="max-w-[1180px] mx-auto px-4 md:px-10 pt-8 pb-20 flex flex-col gap-6">
        <nav aria-label={t("Breadcrumb")} className="text-[13px] text-ifr-text-secondary flex flex-wrap gap-2">
          <Link href="/products?sale=on">
            <a className="text-ifr-text-secondary">{t("Marketplace")}</a>
          </Link>
          <span aria-hidden="true">/</span>
          <span className="text-ifr-text-primary">{t("Checkout")}</span>
        </nav>
        <h1 className="m-0 text-[30px] leading-[36px]" style={heading}>
          {t("Checkout")}
        </h1>

        {loadError ? (
          <MarketNotice
            tone="error"
            title={t("This item can't be bought right now")}
            action={
              <Link href="/products?sale=on">
                <a className="font-semibold">{t("Back to the marketplace")}</a>
              </Link>
            }
          >
            {t(REASONS[loadError] ?? "It may have been sold or its offer changed.")}
          </MarketNotice>
        ) : !item ? (
          <div className="h-[420px] bg-ifr-surface border border-ifr animate-pulse" />
        ) : (
          <div className="flex flex-wrap gap-9 items-start">
            <form
              onSubmit={submit}
              className="flex-[999_1_520px] min-w-0 flex flex-col gap-6"
              data-testid="market-checkout"
            >
              {!user ? (
                <MarketNotice
                  title={t("Sign in to buy")}
                  action={
                    <Link href={{ pathname: "/sign_in", query: { redirect: router.asPath } }}>
                      <a className="font-semibold">{t("Sign in")}</a>
                    </Link>
                  }
                >
                  {t("Your Interfacer account signs the order, so it is recorded as yours.")}
                </MarketNotice>
              ) : null}

              <Panel className="p-5 flex flex-col gap-4">
                <h2 className="m-0 text-[19px]" style={heading}>
                  {service ? t("Your address") : t("Delivery address")}
                </h2>
                <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
                  <label className="flex flex-col gap-1.5">
                    {label(t("First name"))}
                    <input required autoComplete="given-name" className={inputClass} {...field("first_name")} />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    {label(t("Last name"))}
                    <input required autoComplete="family-name" className={inputClass} {...field("last_name")} />
                  </label>
                  <label className="flex flex-col gap-1.5" style={{ gridColumn: "1 / -1" }}>
                    {label(t("Street and number"))}
                    <input required autoComplete="address-line1" className={inputClass} {...field("address_1")} />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    {label(t("Postal code"))}
                    <input required autoComplete="postal-code" className={inputClass} {...field("postal_code")} />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    {label(t("City"))}
                    <input required autoComplete="address-level2" className={inputClass} {...field("city")} />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    {label(t("Country"))}
                    <select required autoComplete="country" className={inputClass} {...field("country_code")}>
                      {COUNTRIES.map(c => (
                        <option key={c} value={c}>
                          {c.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1.5">
                    {label(t("Phone"), false)}
                    <input autoComplete="tel" className={inputClass} {...field("phone")} />
                  </label>
                </div>
                <p className="m-0 text-[13px] text-ifr-text-secondary">
                  {item.kind === "build"
                    ? t("{{maker}} will contact you to arrange pickup or delivery.", { maker: sellerName })
                    : service
                    ? t("The seller contacts you to arrange the service.")
                    : t("The seller ships to this address.")}
                </p>
              </Panel>

              <Panel className="p-5 flex flex-col gap-4">
                <label className="flex items-center gap-2.5 text-[15px] font-semibold">
                  <input
                    type="checkbox"
                    className="w-[18px] h-[18px]"
                    checked={business}
                    disabled={!!session}
                    onChange={e => setBusiness(e.target.checked)}
                    data-testid="market-checkout-business-toggle"
                  />
                  {t("I'm buying for a company")}
                </label>
                {business ? (
                  <>
                    <p className="m-0 text-[13px] text-ifr-text-secondary">
                      {t(
                        "The seller receives these details with the order and sends you the invoice. If the seller is VAT-registered in another EU country and VIES confirms both numbers, you pay the price without VAT (reverse charge): you see the amount before paying."
                      )}
                    </p>
                    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
                      <label className="flex flex-col gap-1.5" style={{ gridColumn: "1 / -1" }}>
                        {label(t("Company name"))}
                        <input
                          required
                          maxLength={200}
                          autoComplete="organization"
                          className={inputClass}
                          data-testid="market-checkout-company"
                          {...companyField("company")}
                        />
                      </label>
                      <label className="flex flex-col gap-1.5" style={{ gridColumn: "1 / -1" }}>
                        {label(t("VAT number"))}
                        <input
                          required
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={`${(billingCountry === "gr" ? "el" : billingCountry).toUpperCase()}…`}
                          aria-invalid={!!error && VAT_REASONS.includes(error)}
                          aria-describedby="market-vat-hint"
                          className={inputClass}
                          data-testid="market-checkout-vat"
                          onBlur={tidyVat}
                          {...companyField("vat_number")}
                        />
                        <span id="market-vat-hint" className="text-[13px] font-normal text-ifr-text-secondary">
                          {t("An EU VAT number of the billing country, with or without its country code.")}
                        </span>
                      </label>
                    </div>
                    <label className="flex items-center gap-2.5 text-[14px]">
                      <input
                        type="checkbox"
                        className="w-[18px] h-[18px]"
                        checked={company.same_as_delivery}
                        disabled={!!session}
                        onChange={e => setCompany(c => ({ ...c, same_as_delivery: e.target.checked }))}
                        data-testid="market-checkout-same-billing"
                      />
                      {service
                        ? t("The billing address is the address above")
                        : t("The billing address is the delivery address")}
                    </label>
                    {company.same_as_delivery ? null : (
                      <fieldset className="m-0 p-0 border-0 flex flex-col gap-3">
                        <legend className="p-0 mb-3 text-[15px] font-semibold">{t("Billing address")}</legend>
                        <div
                          className="grid gap-3"
                          style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}
                        >
                          <label className="flex flex-col gap-1.5">
                            {label(t("First name"), false)}
                            <input
                              autoComplete="billing given-name"
                              className={inputClass}
                              {...billingField("first_name")}
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            {label(t("Last name"), false)}
                            <input
                              autoComplete="billing family-name"
                              className={inputClass}
                              {...billingField("last_name")}
                            />
                          </label>
                          <label className="flex flex-col gap-1.5" style={{ gridColumn: "1 / -1" }}>
                            {label(t("Street and number"))}
                            <input
                              required
                              autoComplete="billing address-line1"
                              className={inputClass}
                              data-testid="market-billing-address"
                              {...billingField("address_1")}
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            {label(t("Postal code"))}
                            <input
                              required
                              autoComplete="billing postal-code"
                              className={inputClass}
                              data-testid="market-billing-postal"
                              {...billingField("postal_code")}
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            {label(t("City"))}
                            <input
                              required
                              autoComplete="billing address-level2"
                              className={inputClass}
                              data-testid="market-billing-city"
                              {...billingField("city")}
                            />
                          </label>
                          <label className="flex flex-col gap-1.5">
                            {label(t("Country"))}
                            <select
                              required
                              autoComplete="billing country"
                              className={inputClass}
                              data-testid="market-billing-country"
                              {...billingField("country_code")}
                            >
                              {COUNTRIES.map(c => (
                                <option key={c} value={c}>
                                  {c.toUpperCase()}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                      </fieldset>
                    )}
                  </>
                ) : null}
              </Panel>

              <Panel className="p-5 flex flex-col gap-3">
                <h2 className="m-0 text-[19px]" style={heading}>
                  {t("Payment")}
                </h2>
                {stripe ? (
                  <>
                    {!payments?.live ? (
                      <p className="m-0 text-[13px]" style={{ color: "#5c4400" }} data-testid="market-stripe-test-mode">
                        <strong>{t("Test mode.")}</strong>{" "}
                        {t("Use a Stripe test card such as 4242 4242 4242 4242. Nothing is charged.")}
                      </p>
                    ) : null}
                    {session ? (
                      <div ref={paymentNode} data-testid="market-stripe-payment" className="min-h-[120px]" />
                    ) : (
                      <p className="m-0 text-[14px]">
                        {t("Fill in the address, then continue: you pay {{seller}} directly, through Stripe.", {
                          seller: sellerName ?? t("the seller"),
                        })}
                      </p>
                    )}
                    <p className="m-0 text-[13px] text-ifr-text-secondary">
                      {chargedWhen(item.kind, item.kind === "stock" ? item.offer : undefined) === "order"
                        ? t(
                            "Your card goes to Stripe only; Interfacer never sees it. The payment is taken once the order is placed, and refunded if it is cancelled."
                          )
                        : t(
                            "Your card goes to Stripe only; Interfacer never sees it. The payment is reserved now and taken only when the seller delivers; if the order is cancelled, nothing is charged."
                          )}
                    </p>
                  </>
                ) : (
                  <div
                    className="flex gap-3 items-start p-3.5 border"
                    style={{ background: "var(--ifr-yellow-bg)", borderColor: "var(--ifr-yellow)" }}
                  >
                    <span className="text-[14px]" style={{ color: "#5c4400" }}>
                      <strong>{t("Pilot: test payment.")}</strong>{" "}
                      {t(
                        "Nothing is charged while the marketplace is in its pilot. The order, its signature and its record on Interfacer are real."
                      )}
                    </span>
                  </div>
                )}
                {payments ? (
                  <p className="m-0 text-[13px] text-ifr-text-secondary" data-testid="market-return-policy">
                    {item.kind === "build"
                      ? t(
                          "You can ask to cancel until it is built, and to return it within {{count}} days of the handover.",
                          {
                            count: payments.return_window_days,
                          }
                        )
                      : service
                      ? t("You can ask to cancel until the seller marks it delivered.")
                      : t(
                          "You can ask to cancel until it is delivered, and to return it within {{count}} days of delivery.",
                          {
                            count: payments.return_window_days,
                          }
                        )}
                  </p>
                ) : null}
              </Panel>

              {error ? (
                <MarketNotice tone="error" title={t("The order was not placed")} testid="market-checkout-error">
                  {onhandRefusal(error, t) ??
                    t(REASONS[reasonKey(error)] ?? "Something went wrong ({{reason}}). Your card was not charged.", {
                      reason: error,
                    })}
                </MarketNotice>
              ) : null}

              <div className="flex flex-col gap-2.5">
                <button
                  type="submit"
                  className={primaryButton + " h-[54px] text-[17px]"}
                  disabled={busy || !user || own || count === null || (stripe && !!session && !payment)}
                  data-testid="market-place-order"
                >
                  {busy
                    ? stripe && !session
                      ? t("Preparing the payment…")
                      : t("Signing and placing your order…")
                    : stripe && !session
                    ? t("Continue to payment · {{total}}", { total: eur(total) })
                    : t("Place order · {{total}}", { total: eur(payable) })}
                </button>
                <p className="m-0 text-[13px] text-ifr-text-secondary text-center">
                  {own
                    ? t("You can't buy your own listing.")
                    : t("Your wallet signs the order. It is recorded on Interfacer as yours.")}
                </p>
              </div>
            </form>

            <aside aria-label={t("Order summary")} className="flex-[1_1_340px] min-w-0 flex flex-col gap-4">
              <Panel>
                <Drawing
                  type={item.kind === "stock" ? "product" : "design"}
                  image={image}
                  alt={item.kind === "stock" ? item.product.title : item.designName}
                  height={150}
                  chip={
                    <TypeChip
                      type={item.kind === "build" ? "build" : service ? "service" : "product"}
                      label={item.kind === "build" ? t("Build") : service ? t("Service") : t("Product")}
                    />
                  }
                />
                <div className="p-5 flex flex-col gap-3">
                  <strong className="text-[18px]" style={heading}>
                    {item.kind === "stock" ? item.product.title : item.designName}
                  </strong>
                  {item.kind === "build" ? (
                    <span className="text-[13px] text-ifr-text-secondary">
                      {[
                        t("{{count}} pieces", { count: item.match.quote.quantity }),
                        item.requirements.process.map(processLabel).join(", "),
                        item.requirements.materials.join(", "),
                      ].join(" · ")}
                    </span>
                  ) : null}
                  {sellerName ? (
                    <span className="flex items-center gap-2 text-[14px]">
                      <Avatar name={sellerName} size={28} />
                      {item.kind === "build"
                        ? t("Built by {{name}}", { name: sellerName })
                        : t("Sold by {{name}}", { name: sellerName })}
                    </span>
                  ) : null}
                  <dl className="m-0 pt-3 border-t border-[#e3e4e6] flex flex-col gap-2 text-[14px]">
                    {item.kind === "build" ? (
                      <>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ifr-text-secondary">{t("Setup")}</dt>
                          <dd className="m-0">{eur(item.match.service.base_price_eur)}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-ifr-text-secondary">
                            {t("{{count}} × {{price}} per piece", {
                              count: item.match.quote.quantity,
                              price: eur(item.match.service.per_unit_price_eur),
                            })}
                          </dt>
                          <dd className="m-0">
                            {eur(item.match.service.per_unit_price_eur * item.match.quote.quantity)}
                          </dd>
                        </div>
                      </>
                    ) : (
                      <>
                        {inStock > 1 ? (
                          <UnitStepper
                            label={service ? t("Bookings") : t("Quantity")}
                            value={units}
                            onChange={setUnits}
                            min={1}
                            max={inStock}
                            disabled={busy || !!session}
                            testid="market-checkout-units"
                          />
                        ) : null}
                        <div className="flex justify-between gap-3">
                          <dt className="text-ifr-text-secondary" data-testid="market-checkout-line">
                            {t("{{count}} × {{price}}", { count: count ?? 1, price: eur(unitPrice) })}
                          </dt>
                          <dd className="m-0">{eur(total)}</dd>
                        </div>
                      </>
                    )}
                    {vatView.rows.map(r => (
                      <div key={r.label} className="flex justify-between gap-3" data-testid="market-checkout-vat-row">
                        <dt className="text-ifr-text-secondary">{t(r.label, r.params)}</dt>
                        <dd className="m-0">{eurCents(r.cents)}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between gap-3 pt-2 border-t border-[#e3e4e6]">
                      <dt className="font-semibold text-[16px]">{t("Total")}</dt>
                      <dd className="m-0 text-[22px]" style={heading} data-testid="market-checkout-total">
                        {eur(payable)}
                      </dd>
                    </div>
                  </dl>
                  {vatView.note ? (
                    <p className="m-0 text-[13px] text-ifr-text-secondary" data-testid="market-checkout-vat-note">
                      {t(vatView.note)}
                    </p>
                  ) : null}
                </div>
              </Panel>
              <div className="p-5 bg-ifr-dark text-ifr-text-inverse flex flex-col gap-3.5">
                <p
                  className="m-0 uppercase text-ifr-yellow text-[13px] tracking-[0.1em]"
                  style={{ ...heading, fontWeight: 500 }}
                >
                  {t("What happens next")}
                </p>
                <ol className="m-0 p-0 list-none flex flex-col gap-3.5">
                  {(item.kind === "build"
                    ? [
                        [
                          t("{{maker}} gets your order", { maker: sellerName }),
                          t("Your signed payment is recorded on Interfacer."),
                        ],
                        [
                          t("They build it"),
                          item.match.listing?.lead_days
                            ? t("About {{count}} days. You can follow each step.", {
                                count: item.match.listing.lead_days,
                              })
                            : t("You can follow each step."),
                        ],
                        [t("It is handed over to you"), t("Ownership moves to you, with its passport.")],
                      ]
                    : service
                    ? [
                        [t("The seller gets your booking"), t("Your signed payment is recorded on Interfacer.")],
                        [t("They perform the service"), t("As you arrange it together.")],
                        [t("It is recorded on Interfacer"), t("When the seller marks it delivered.")],
                      ]
                    : [
                        [t("The seller gets your order"), t("Your signed payment is recorded on Interfacer.")],
                        [t("They ship it"), t("To the address above.")],
                        [t("Ownership moves to you"), t("With the product's Digital Product Passport.")],
                      ]
                  ).map(([title, sub], i) => (
                    <li key={i} className="flex gap-3">
                      <span
                        className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[12px] box-border"
                        style={{
                          border: `1.5px solid ${i === 0 ? "var(--ifr-yellow)" : "rgba(255,255,255,0.4)"}`,
                          color: i === 0 ? "var(--ifr-yellow)" : "inherit",
                        }}
                      >
                        {i + 1}
                      </span>
                      <span className="flex flex-col">
                        <strong className="text-[14px]">{title}</strong>
                        <span className="text-[13px] text-ifr-text-inverse-secondary">{sub}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};

Checkout.publicPage = true;

export default Checkout;
