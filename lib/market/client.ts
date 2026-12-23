// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Browser-side client for the Interfacer × Medusa marketplace. It talks
// ONLY to the GUI's own /api/market/* proxy (never to Medusa directly, never
// receiving a private key). Logged-in buyers sign with their browser wallet;
// only disposable demo buyers/suppliers use the Medusa dev signer.
//
// This is a faithful port of the reference storefront client
// (interfacer-medusa/medusa/src/storefront/app.js): same call sequences, same
// shapes. LOCAL DEV ONLY — seeded data, labeled stand-in receipts.

import {
  AfterSaleCase,
  AfterSaleView,
  BuildListing,
  BuildListingParams,
  CatalogDocument,
  CatalogKind,
  Design,
  JourneyState,
  LiveCatalog,
  MarketError,
  MatchResult,
  CaseKind,
  CartVat,
  CheckoutAddress,
  MarketPaymentSession,
  MarketRefund,
  OnboardResult,
  Order,
  PaymentsOverview,
  Receipt,
  Result,
  Scene,
  SellerApproval,
  SellerApprovalView,
  SellerDashboard,
  SellerDecision,
  SellerTaxProfile,
  ServiceData,
  ShippingAddress,
  StockChange,
  StoreProduct,
  TaxProfileView,
} from "./types";

// What the checkout reads of a Medusa cart.
type CartView = {
  completed_at?: string | null;
  items?: { id: string; variant_id?: string | null; quantity: number | string }[];
};

import type { BuyerWallet, PreparedOperation } from "./wallet";
import { PRIVATE_BILLING } from "./vat";

// Real payments (Stripe direct charges): the payment is made on the SELLER's
// Stripe account. The page confirms it with Stripe.js (an authorization only;
// builds and services are charged once the order exists, products at delivery) and persists
// the journey before a payment method may redirect the browser away.
export interface PaymentConfirmation {
  confirm(clientSecret: string, stripeAccount: string): Promise<void>;
  save(state: JourneyState): void;
}

export const SYSTEM_PROVIDER = "pp_system_default";
import { checkRelayBody, type RelayStep } from "./relay";

export interface MarketClientOptions {
  wallet?: BuyerWallet;
  // Enforced Zenflows authz: signs an exact GraphQL body as the signed-in person
  // (the SDK's signGraphQLRequest), returning the zenflows-sign value.
  zenflowsSigner?: (body: string) => Promise<string>;
  baseUrl?: string; // default "" (relative; the browser same-origin proxy)
  fetchImpl?: typeof fetch;
}

const ORDER_FIELDS =
  "+customer_id,+metadata,+items.metadata,+payment_collections.payments.*,+payment_collections.payment_sessions.*,+fulfillments.*,+items.detail.*";

export function createMarketClient(opts: MarketClientOptions = {}) {
  const base = opts.baseUrl ?? "";
  const f = opts.fetchImpl ?? fetch;
  let scene: Scene | null = null;
  let token: string | null = null;

  const url = (medusaPath: string) => `${base}/api/market/${medusaPath}`;
  // A pilot names the instance every envelope is for; a local stack names none.
  const audience = () => (scene?.context.audience ? { audience: scene.context.audience } : {});

  // Low-level call. Throws MarketError(reason,status) on a non-ok response, so
  // callers either catch it or let a page-facing wrapper turn it into Result.
  async function api<T = any>(path: string, body?: unknown, signature?: string): Promise<T> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (scene) headers["x-publishable-api-key"] = scene.context.publishable_key;
    if (token) headers["Authorization"] = "Bearer " + token;
    if (signature) headers["X-Interfacer-Auth"] = signature;
    const res = await f(path, {
      method: body === undefined ? "GET" : "POST",
      headers,
      credentials: "same-origin",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result: any = await res.json();
    if (!res.ok) {
      throw new MarketError(
        result?.reason || result?.message || "market_error",
        res.status,
        result?.message || result?.reason
      );
    }
    return result as T;
  }

  // The one operation each user action may sign: a server-prepared operation
  // for any other op (or another person) is refused before the wallet sees it.
  const EXPECTED_OP: Record<string, string> = {
    checkout: "commerce.order.authorize",
    build: "commerce.order.build.purchase",
    capture: "commerce.order.dev.capture",
    deliver: "commerce.order.deliver",
    produce: "commerce.order.produce",
  };

  async function sign(action: Record<string, unknown>): Promise<{ header: string }> {
    if (!token) throw new MarketError("not_connected", 401);
    if (opts.wallet) {
      const operation = await api<PreparedOperation>(url("market/store/prepare"), action);
      if (operation.op !== EXPECTED_OP[String(action.action)])
        throw new MarketError("buyer_wallet_operation_forbidden", 403);
      if (operation.person === opts.wallet.personId)
        return { header: await opts.wallet.sign({ ...operation, ...audience() }) };
      // Live: there is no dev signer; only standalone fixture suppliers remain.
      if (scene?.live || !["deliver", "produce"].includes(String(action.action)))
        throw new MarketError("buyer_wallet_operation_forbidden", 403);
    }
    return api(url("dev/store/sign"), action);
  }

  // Owner/seller operations whose params the user chose (catalog documents,
  // listings): signed directly by the wallet as the signed-in person.
  async function ownerSigned<T = any>(path: string, op: string, params: Record<string, unknown>, body: unknown) {
    if (!opts.wallet) throw new MarketError("login_required", 401);
    if (!scene) scene = await api<Scene>(url("market/store/config"));
    const header = await opts.wallet.sign({ op, params, person: opts.wallet.personId, ...audience() });
    return api<T>(path, body, header);
  }

  async function signed<T = any>(path: string, body: unknown, action: Record<string, unknown>): Promise<T> {
    const proof = await sign(action);
    return api<T>(path, body, proof.header);
  }

  function ok<T>(data: T): Result<T> {
    return { ok: true, data };
  }
  function fail(e: unknown): Result<never> {
    const reason =
      e instanceof MarketError
        ? e.reason
        : e instanceof Error && /^(buyer_wallet_|invalid_base58_key)/.test(e.message)
        ? e.message
        : "market_upstream_unreachable";
    return { ok: false, reason };
  }

  // --- page-facing API (each returns a Result) ---

  // One login at a time: components that connect together share it (a second
  // challenge would make the first one's signature stale).
  let connecting: Promise<Result<Scene>> | null = null;
  function connect(): Promise<Result<Scene>> {
    if (!connecting) connecting = connectOnce().finally(() => (connecting = null));
    return connecting;
  }

  // A fresh challenge signed by the wallet. Medusa checks the signature with
  // Zenflows; when that check times out under load it answers
  // authorization_denied, so a refused login is tried once more.
  async function walletLogin(wallet: NonNullable<typeof opts.wallet>) {
    for (let attempt = 0; ; attempt++) {
      try {
        const { challenge } = await api<{ challenge: string }>(
          url("market/store/session") + "?" + new URLSearchParams({ person: wallet.personId })
        );
        const signature = await wallet.sign({
          op: "commerce.session.create",
          params: { challenge },
          person: wallet.personId,
          ...audience(),
        });
        return await api<{ token: string; customer_id: string; buyer_person_id: string; email: string }>(
          url("market/store/session"),
          {},
          signature
        );
      } catch (e) {
        const transient =
          e instanceof MarketError && ["authorization_denied", "buyer_challenge_invalid"].includes(e.reason);
        if (!transient || attempt >= 1) throw e;
      }
    }
  }

  async function connectOnce(): Promise<Result<Scene>> {
    try {
      scene = await api<Scene>(url("market/store/config"));
      token = null;
      if (opts.wallet) {
        const login = await walletLogin(opts.wallet);
        if (login.buyer_person_id !== opts.wallet.personId) throw new MarketError("buyer_identity_mismatch", 403);
        token = login.token;
        scene = {
          ...scene,
          customer_id: login.customer_id,
          buyer_person_id: login.buyer_person_id,
          email: login.email,
          password: "",
        };
      } else if (scene.live) {
        // Live mode discloses no demo login: buying and selling need a wallet.
        throw new MarketError("login_required", 401);
      } else {
        const login = await api<{ token: string }>(url("auth/customer/emailpass"), {
          email: scene.email,
          password: scene.password,
        });
        token = login.token;
      }
      return ok(scene);
    } catch (e) {
      scene = null;
      token = null;
      return fail(e);
    }
  }

  // Read-only: the public scene (publishable key, region, live listings) with
  // no session, so anyone can browse. Buying still needs connect().
  async function browse(): Promise<Result<Scene>> {
    try {
      if (!scene) scene = await api<Scene>(url("market/store/config"));
      return ok(scene);
    } catch (e) {
      return fail(e);
    }
  }

  async function catalog(): Promise<Result<StoreProduct[]>> {
    try {
      if (!scene) throw new MarketError("not_connected", 0);
      const query = new URLSearchParams({
        region_id: scene.context.region_id,
        limit: "100",
        fields:
          "id,title,metadata,variants.id,variants.manage_inventory,variants.inventory_quantity,variants.calculated_price.*",
      });
      for (const p of scene.products) query.append("id[]", p.product_id);
      const { products } = await api<{ products: StoreProduct[] }>(url("store/products") + "?" + query.toString());
      return ok(products);
    } catch (e) {
      return fail(e);
    }
  }

  async function listDesigns(): Promise<Result<Design[]>> {
    try {
      const { designs } = await api<{ designs: Design[] }>(url("market/designs"));
      return ok(designs);
    } catch (e) {
      return fail(e);
    }
  }

  async function match(designId: string): Promise<Result<MatchResult>> {
    try {
      const result = await api<MatchResult>(url("market/match"), { designId });
      return ok(result);
    } catch (e) {
      return fail(e);
    }
  }

  async function services(): Promise<Result<ServiceData[]>> {
    try {
      const { services } = await api<{ services: ServiceData[] }>(url("market/services"));
      return ok(services);
    } catch (e) {
      return fail(e);
    }
  }

  async function liveCatalog(): Promise<Result<LiveCatalog>> {
    try {
      return ok(await api<LiveCatalog>(url("market/catalog")));
    } catch (e) {
      return fail(e);
    }
  }

  async function buildListings(
    q: { service?: string; design?: string; provider?: string; includeInactive?: boolean } = {}
  ): Promise<Result<BuildListing[]>> {
    try {
      const query = new URLSearchParams();
      if (q.service) query.set("service", q.service);
      if (q.design) query.set("design", q.design);
      if (q.provider) query.set("provider", q.provider);
      if (q.includeInactive) query.set("include_inactive", "1");
      const qs = query.toString();
      const { listings } = await api<{ listings: BuildListing[] }>(
        url("market/catalog/build-listings") + (qs ? "?" + qs : "")
      );
      return ok(listings);
    } catch (e) {
      return fail(e);
    }
  }

  // The service owner signs exactly these params; Medusa rechecks ownership,
  // registration and fit before recording a new revision.
  async function setBuildListing(params: BuildListingParams): Promise<Result<{ created: boolean }>> {
    try {
      const path = url("market/catalog/build-listings");
      return ok(await ownerSigned<{ created: boolean }>(path, "catalog.build.list", { ...params }, { ...params }));
    } catch (e) {
      return fail(e);
    }
  }

  // The signed-in buyer's own Medusa orders, newest first.
  async function myOrders(): Promise<Result<Order[]>> {
    try {
      if (!token) throw new MarketError("login_required", 401);
      const q = new URLSearchParams({
        fields: ORDER_FIELDS + ",+items.title,+items.product_title",
        order: "-created_at",
        limit: "50",
      });
      const { orders } = await api<{ orders: Order[] }>(url("store/orders") + "?" + q.toString());
      return ok(orders);
    } catch (e) {
      return fail(e);
    }
  }

  async function readOrder(id: string): Promise<Result<Order>> {
    try {
      const q = new URLSearchParams({ fields: ORDER_FIELDS });
      const { order } = await api<{ order: Order }>(url(`store/orders/${encodeURIComponent(id)}`) + "?" + q.toString());
      return ok(order);
    } catch (e) {
      return fail(e);
    }
  }

  const DEMO_ADDRESS: ShippingAddress = {
    first_name: "Local",
    last_name: "Demo",
    address_1: "Teststrasse 1",
    city: "Berlin",
    postal_code: "10115",
    country_code: "de",
  };

  async function newCart(address: CheckoutAddress = DEMO_ADDRESS): Promise<string> {
    if (!scene) throw new MarketError("not_connected", 0);
    const { billing, ...shipping } = address;
    const { cart } = await api<{ cart: { id: string } }>(url("store/carts"), {
      region_id: scene.context.region_id,
      sales_channel_id: scene.context.sales_channel_id,
      email: scene.email,
      shipping_address: shipping,
      // A business buyer's company, VAT number and billing address (#961).
      ...(billing ? { billing_address: billing } : {}),
    });
    const bound = await api<{ cart: { id: string } }>(url(`store/carts/${cart.id}/customer`), {});
    return bound.cart.id;
  }

  // A retry's cart (still open) gets what the buyer typed now, a corrected
  // address or VAT number: the buyer signs what is on the cart. Never once the
  // payment being confirmed is open on it (callers check). `billing: null`
  // turns a business buyer back into a private one.
  async function updateAddress(cartId: string, address?: CheckoutAddress) {
    if (!address) return;
    const { billing, ...shipping } = address;
    await api(url(`store/carts/${cartId}`), {
      shipping_address: shipping,
      ...(billing ? { billing_address: billing } : billing === null ? { billing_address: PRIVATE_BILLING } : {}),
    });
  }

  // A product's cart holds ONE line of the units being bought: added once, and
  // set again if the buyer changed the quantity before paying. Medusa refuses
  // more than are available.
  async function stockLine(cartId: string, cart: CartView, variantId: string, quantity = 1) {
    if (!Number.isInteger(quantity) || quantity < 1) throw new MarketError("invalid_quantity", 400);
    const line = cart.items?.find(i => i.variant_id === variantId);
    if (!line) await api(url(`store/carts/${cartId}/line-items`), { variant_id: variantId, quantity });
    else if (Number(line.quantity) !== quantity)
      await api(url(`store/carts/${cartId}/line-items/${line.id}`), { quantity });
  }

  // Stripe, step 1 of the checkout: the cart (and the build's accepted quote)
  // and the payment session the server opens on the seller's account, with
  // Interfacer's commission. Stripe.js needs that account to show the form.
  async function preparePayment(
    kind: "stock" | "build",
    target: string,
    state: JourneyState,
    address?: CheckoutAddress
  ): Promise<Result<JourneyState & { amountCents: number; vat: CartVat | null }>> {
    try {
      const fresh = !state.cartId;
      if (!state.cartId) state.cartId = await newCart(address);
      const { cart } = await api<{ cart: CartView }>(url(`store/carts/${state.cartId}`));
      if (cart.completed_at) throw new MarketError("cart_already_completed", 409);
      // A payment opened earlier and never confirmed is replaced below.
      if (!fresh && !state.authorized) await updateAddress(state.cartId, address);
      if (kind === "build") {
        await signed(
          url("market/build-orders"),
          { cartId: state.cartId, quoteId: target },
          { action: "build", cartId: state.cartId, quoteId: target }
        );
      } else {
        await stockLine(state.cartId, cart, target, state.quantity);
      }
      const session = await api<MarketPaymentSession>(url("market/store/payment"), { cartId: state.cartId });
      state.clientSecret = session.client_secret;
      state.stripeAccount = session.stripe_account;
      // The server's VAT treatment (#1008): the amount is the net under reverse charge.
      return ok({ ...state, amountCents: session.amount_cents, vat: session.vat ?? null });
    } catch (e) {
      return fail(e);
    }
  }

  // Drives the full purchase for one journey. `state` is owned and persisted by
  // the caller; it is mutated and returned so a retry resumes the same cart/order.
  async function purchase(
    kind: "stock" | "build",
    target: string,
    state: JourneyState,
    address?: CheckoutAddress,
    pay?: PaymentConfirmation
  ): Promise<Result<JourneyState>> {
    try {
      const fresh = !state.cartId;
      if (!state.cartId) state.cartId = await newCart(address);
      if (!state.orderId) {
        const { cart } = await api<{ cart: CartView }>(url(`store/carts/${state.cartId}`));
        if (!cart.completed_at) {
          if (!fresh && !state.clientSecret && !state.authorized) await updateAddress(state.cartId, address);
          const provider = scene?.payments?.provider_id ?? SYSTEM_PROVIDER;
          // Stripe: preparePayment() already filled the cart.
          if (provider === SYSTEM_PROVIDER && kind === "build") {
            await signed(
              url("market/build-orders"),
              { cartId: state.cartId, quoteId: target },
              { action: "build", cartId: state.cartId, quoteId: target }
            );
          } else if (provider === SYSTEM_PROVIDER && kind === "stock") {
            await stockLine(state.cartId, cart, target, state.quantity);
          }
          if (provider === SYSTEM_PROVIDER) {
            const { payment_collection } = await api<{ payment_collection: { id: string } }>(
              url("store/payment-collections"),
              { cart_id: state.cartId }
            );
            await api(url(`store/payment-collections/${payment_collection.id}/payment-sessions`), {
              provider_id: provider,
            });
          } else if (!state.authorized) {
            // Stripe: preparePayment() opened the payment on the seller's
            // account; the buyer confirms it now (or did, before a bank redirect).
            if (!pay) throw new MarketError("payment_confirmation_required", 400);
            if (!state.clientSecret || !state.stripeAccount) throw new MarketError("payment_session_required", 400);
            try {
              await pay.confirm(state.clientSecret, state.stripeAccount);
            } catch (e) {
              // A refused or abandoned payment starts over with a fresh session.
              delete state.clientSecret;
              delete state.stripeAccount;
              pay.save(state);
              throw e;
            }
            state.authorized = true;
            pay.save(state);
          }
        }
        const result = await signed<{ type: string; order?: { id: string }; error?: { message?: string } }>(
          url(`store/carts/${state.cartId}/complete`),
          {},
          { action: "checkout", cartId: state.cartId }
        );
        if (result.type !== "order" || !result.order)
          throw new MarketError(result.error?.message || "order_refused", 400);
        state.orderId = result.order.id;
      }
      // Test provider, Stripe builds and services are charged now; Stripe products when
      // the seller delivers (the server decides and says which).
      const capture = await signed<{ captured?: boolean }>(
        url("market/store/capture"),
        { orderId: state.orderId },
        { action: "capture", orderId: state.orderId }
      );
      state.paid = true;
      state.captured = capture?.captured !== false;
      return ok(state);
    } catch (e) {
      return fail(e);
    }
  }

  async function markMilestone(kind: "stock" | "build", orderId: string): Promise<Result<Receipt>> {
    try {
      const action = kind === "stock" ? "deliver" : "produce";
      const route = kind === "stock" ? "orders" : "build-orders";
      const result = await signed<{ receipt: Receipt }>(
        url(`market/${route}/${orderId}/${action}`),
        {},
        { action, orderId }
      );
      return ok(result.receipt);
    } catch (e) {
      return fail(e);
    }
  }

  async function receipts(): Promise<Result<Receipt[]>> {
    try {
      const { receipts } = await api<{ receipts: Receipt[] }>(url("market/receipts"));
      const mine = scene ? receipts.filter(r => r.receiver_id === scene!.buyer_person_id) : receipts;
      return ok(mine);
    } catch (e) {
      return fail(e);
    }
  }

  // Advances a pending Zenflows sync now (the server still reconciles first and
  // never re-sends a step it cannot prove absent), then re-reads that receipt.
  async function retrySync(orderId: string, syncId: string): Promise<Result<Receipt>> {
    try {
      await api(url(`market/zenflows-sync/${encodeURIComponent(syncId)}/retry`), {});
      // By order, not by buyer: a seller retries the sync of an order they sold.
      const all = await api<{ receipts: Receipt[] }>(url("market/receipts"));
      const receipt = all.receipts.find(r => r.order_id === orderId);
      if (!receipt) throw new MarketError("receipt_not_found", 404);
      return ok(receipt);
    } catch (e) {
      return fail(e);
    }
  }

  // --- seller / owner (live mode) ---

  async function sellerDashboard(): Promise<Result<SellerDashboard>> {
    try {
      return ok(await api<SellerDashboard>(url("market/store/seller")));
    } catch (e) {
      return fail(e);
    }
  }

  async function registerCatalog(kind: CatalogKind, resourceId: string, document: CatalogDocument) {
    try {
      const params = { resource_id: resourceId, document };
      const path = url(`market/catalog/${kind === "design" ? "designs" : "services"}`);
      return ok(await ownerSigned<{ created: boolean }>(path, `catalog.${kind}.register`, params, params));
    } catch (e) {
      return fail(e);
    }
  }

  // Put units of the person's own Zenflows product on sale: create the live
  // listing, publish its EUR price, set up its checkout and set how many units
  // are available (all owner-signed). Listing a resource again (sold out, or
  // a new price) reuses its listing.
  async function listProduct(
    resourceId: string,
    priceEUR: number,
    units = 1
  ): Promise<Result<{ listing_id: string; stock: StockChange }>> {
    return listResource("product", resourceId, priceEUR, units);
  }

  // Sell the person's own Zenflows service on its own (not as the build of a
  // design): same steps as a product, and `bookings` is how many can be bought
  // now. Delivering one later records that the service was performed.
  async function listService(
    resourceId: string,
    priceEUR: number,
    bookings = 1
  ): Promise<Result<{ listing_id: string; stock: StockChange }>> {
    return listResource("service", resourceId, priceEUR, bookings);
  }

  async function listResource(
    offer: "product" | "service",
    resourceId: string,
    priceEUR: number,
    units: number
  ): Promise<Result<{ listing_id: string; stock: StockChange }>> {
    try {
      const body = { resource_id: resourceId };
      const created = await ownerSigned<{ binding: { id: string } }>(
        url(offer === "service" ? "market/listings/service" : "market/listings/live"),
        offer === "service" ? "commerce.listing.service.create" : "commerce.listing.live.create",
        body,
        body
      );
      const id = created.binding.id;
      await ownerSigned(
        url(`market/listings/${id}/publish`),
        "commerce.listing.publish",
        { listing_id: id, priceEUR },
        { priceEUR }
      );
      await ownerSigned(
        url(`market/listings/${id}/checkout`),
        "commerce.listing.checkout.setup",
        { listing_id: id },
        {}
      );
      const stock = await stockRequest(id, units);
      return ok({ listing_id: id, stock });
    } catch (e) {
      return fail(e);
    }
  }

  function stockRequest(listingId: string, available: number) {
    if (!Number.isInteger(available) || available < 0) throw new MarketError("invalid_quantity", 400);
    return ownerSigned<StockChange>(
      url(`market/listings/${listingId}/stock`),
      "commerce.listing.stock",
      { listing_id: listingId, available },
      { available }
    );
  }

  // How many units of the person's listing are on sale NOW: restocking and
  // withdrawing unsold units both set this number (a retry sets it again, it
  // never adds twice). Units buyers paid for are never touched.
  async function setStock(listingId: string, available: number): Promise<Result<StockChange>> {
    try {
      return ok(await stockRequest(listingId, available));
    } catch (e) {
      return fail(e);
    }
  }

  // Enforced authz: sign each pending Zenflows write of my own sale. Medusa
  // hands over the exact body; it is checked (my mutation shapes, me as
  // provider, the order's buyer as receiver) before the wallet signs it.
  async function signSync(orderId: string, syncId: string, buyer: string, quantity?: number): Promise<Result<Receipt>> {
    try {
      if (!opts.wallet || !opts.zenflowsSigner) throw new MarketError("login_required", 401);
      const path = url(`market/store/zenflows-sync/${encodeURIComponent(syncId)}`);
      for (let i = 0; i < 4; i++) {
        const next = await api<{ step?: RelayStep; body?: string }>(path + "/next");
        if (!next.step || !next.body) break;
        checkRelayBody(next.step, next.body, opts.wallet.personId, buyer, quantity);
        const signature = await opts.zenflowsSigner(next.body);
        await api(path + "/sign", { step: next.step, body: next.body, signature });
      }
      const all = await api<{ receipts: Receipt[] }>(url("market/receipts"));
      const receipt = all.receipts.find(r => r.order_id === orderId);
      if (!receipt) throw new MarketError("receipt_not_found", 404);
      return ok(receipt);
    } catch (e) {
      return fail(
        e instanceof Error && e.message.startsWith("relay_body_refused") ? new MarketError(e.message, 400) : e
      );
    }
  }

  // --- the seller's own Stripe account (direct charges) ---

  async function payouts(): Promise<Result<PaymentsOverview>> {
    try {
      return ok(await api<PaymentsOverview>(url("market/store/payouts")));
    } catch (e) {
      return fail(e);
    }
  }

  // The seller signs the commission terms in force and gets a link to Stripe's
  // onboarding of their own Stripe account: nothing of it passes through us.
  async function onboardPayouts(
    country: string,
    terms: { terms_version: string; fee_bps: number; fee_fixed_cents: number }
  ): Promise<Result<OnboardResult>> {
    try {
      const params = { country, ...terms };
      return ok(
        await ownerSigned<OnboardResult>(
          url("market/store/payouts/onboard"),
          "commerce.payouts.onboard",
          params,
          params
        )
      );
    } catch (e) {
      return fail(e);
    }
  }

  // --- VAT (#1008): the seller's registration and rate, signed by them ---

  async function sellerApproval(): Promise<Result<SellerApprovalView>> {
    try {
      return ok(await api<SellerApprovalView>(url("market/store/seller/approval")));
    } catch (e) {
      return fail(e);
    }
  }

  async function requestSellerApproval(message: string): Promise<Result<SellerApprovalView & { created: boolean }>> {
    try {
      const params = { message };
      return ok(
        await ownerSigned(url("market/store/seller/approval"), "commerce.seller.approval.request", params, params)
      );
    } catch (e) {
      return fail(e);
    }
  }

  // Administrators only: everyone who asked to sell, pending first.
  async function sellerApprovals(): Promise<Result<SellerApproval[]>> {
    try {
      return ok((await api<{ approvals: SellerApproval[] }>(url("market/store/seller-approvals"))).approvals);
    } catch (e) {
      return fail(e);
    }
  }

  async function decideSellerApproval(d: SellerDecision): Promise<Result<SellerApproval>> {
    try {
      const params = { person_id: d.person_id, revision: d.revision, decision: d.decision, reason: d.reason };
      return ok(
        (
          await ownerSigned<{ approval: SellerApproval }>(
            url("market/store/seller-approvals"),
            "commerce.seller.approval.decide",
            params,
            params
          )
        ).approval
      );
    } catch (e) {
      return fail(e);
    }
  }

  async function taxProfile(): Promise<Result<TaxProfileView>> {
    try {
      return ok(await api<TaxProfileView>(url("market/store/seller/tax-profile")));
    } catch (e) {
      return fail(e);
    }
  }

  async function saveTaxProfile(profile: SellerTaxProfile): Promise<Result<TaxProfileView>> {
    try {
      const params = {
        vat_registered: profile.vat_registered,
        vat_number: profile.vat_registered ? profile.vat_number : null,
        vat_rate_bps: profile.vat_registered ? profile.vat_rate_bps : null,
      };
      return ok(
        await ownerSigned<TaxProfileView>(
          url("market/store/seller/tax-profile"),
          "commerce.seller.tax_profile",
          params,
          params
        )
      );
    } catch (e) {
      return fail(e);
    }
  }

  // --- after-sale: the order's buyer or seller ---

  async function aftersale(orderId: string): Promise<Result<AfterSaleView>> {
    try {
      return ok(await api<AfterSaleView>(url(`market/orders/${encodeURIComponent(orderId)}/aftersale`)));
    } catch (e) {
      return fail(e);
    }
  }

  const orderPath = (orderId: string, rest: string) => url(`market/orders/${encodeURIComponent(orderId)}/${rest}`);

  async function openCase(orderId: string, kind: CaseKind, reason: string): Promise<Result<AfterSaleCase>> {
    try {
      const params = { order_id: orderId, kind, reason };
      const res = await ownerSigned<{ case: AfterSaleCase }>(
        orderPath(orderId, "cases"),
        "commerce.order.case.open",
        params,
        params
      );
      return ok(res.case);
    } catch (e) {
      return fail(e);
    }
  }

  async function caseStep(
    orderId: string,
    caseId: string,
    step: "withdraw" | "respond" | "returned",
    params: Record<string, unknown>
  ): Promise<Result<AfterSaleCase>> {
    try {
      const op = {
        withdraw: "commerce.order.case.withdraw",
        respond: "commerce.order.case.respond",
        returned: "commerce.order.case.returned",
      }[step];
      const body = { order_id: orderId, case_id: caseId, ...params };
      const res = await ownerSigned<{ case: AfterSaleCase }>(
        orderPath(orderId, `cases/${encodeURIComponent(caseId)}/${step}`),
        op,
        body,
        body
      );
      return ok(res.case);
    } catch (e) {
      return fail(e);
    }
  }

  const withdrawCase = (orderId: string, caseId: string) => caseStep(orderId, caseId, "withdraw", {});
  const respondCase = (orderId: string, caseId: string, decision: "accept" | "reject", note: string) =>
    caseStep(orderId, caseId, "respond", { decision, note });
  const confirmReturn = (orderId: string, caseId: string, refundCents: number, note: string) =>
    caseStep(orderId, caseId, "returned", { refund_cents: refundCents, note });

  async function refund(orderId: string, amountCents: number, reason: string): Promise<Result<MarketRefund>> {
    try {
      const params = { order_id: orderId, amount_cents: amountCents, reason };
      const res = await ownerSigned<{ refund: MarketRefund }>(
        orderPath(orderId, "refunds"),
        "commerce.order.refund",
        params,
        params
      );
      return ok(res.refund);
    } catch (e) {
      return fail(e);
    }
  }

  // Sellers sign their own milestone; the order need not be theirs as a buyer.
  async function markSold(kind: "stock" | "build", orderId: string) {
    return markMilestone(kind, orderId);
  }

  return {
    api,
    signed,
    browse,
    connect,
    catalog,
    listDesigns,
    services,
    liveCatalog,
    buildListings,
    setBuildListing,
    myOrders,
    match,
    readOrder,
    purchase,
    markMilestone,
    receipts,
    retrySync,
    sellerDashboard,
    registerCatalog,
    listProduct,
    listService,
    markSold,
    signSync,
    setStock,
    payouts,
    onboardPayouts,
    sellerApproval,
    requestSellerApproval,
    sellerApprovals,
    decideSellerApproval,
    taxProfile,
    saveTaxProfile,
    preparePayment,
    aftersale,
    openCase,
    withdrawCase,
    respondCase,
    confirmReturn,
    refund,
    get scene() {
      return scene;
    },
  };
}

export type MarketClient = ReturnType<typeof createMarketClient>;
