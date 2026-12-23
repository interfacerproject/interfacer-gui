// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Dyne.org foundation <foundation@dyne.org>.
//
// Types for the local Interfacer × Medusa marketplace client. LOCAL DEV ONLY:
// catalog is seeded. A zenflows_event_id confirms a live handover on the local
// ledger; otherwise the receipt is local-only. See docs/marketplace-gui-STATUS.md

export interface SceneProduct {
  product_id: string;
  variant_id: string;
  listing_id: string;
  resource_id: string;
  dpp_id: string;
  seller_person_id?: string; // live listings only
  // A service sold on its own, or units of a product (absent on older servers).
  offer?: OfferKind;
}

export type OfferKind = "product" | "service";

// Standalone: a disposable fixture buyer login. Live (Medusa configured with a
// Zenflows URL): no login is disclosed; every person signs with their wallet.
export interface Scene {
  label: string;
  run: string;
  live?: boolean;
  email: string;
  password: string;
  buyer_person_id: string;
  customer_id: string;
  context: {
    publishable_key: string;
    region_id: string;
    sales_channel_id: string;
    audience?: string; // a pilot Medusa's envelope audience
  };
  products: SceneProduct[];
  payments?: ScenePayments;
}

// How buyers pay and what sellers keep (public facts from Medusa's config).
// Stripe: direct charges, the buyer pays the seller's own Stripe account and
// Interfacer's commission is deducted by Stripe; stock is charged at delivery.
export interface ScenePayments {
  provider: "system" | "stripe";
  provider_id: string;
  terms: FeeTerms;
  return_window_days: number;
  publishable_key?: string; // Stripe only
  live?: boolean; // Stripe live keys: real money
  charges?: "direct";
  capture?: { stock: "delivery"; build: "order"; service?: "order" };
  authorization_days?: number;
}

export interface FeeTerms {
  terms_version: string;
  fee_bps: number;
  fee_fixed_cents: number;
}

// --- the seller's own Stripe account ---

export interface ConnectStatus {
  account_id: string;
  details_submitted: boolean;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  ready: boolean;
  requirements_due: string[];
  disabled_reason: string | null;
  stale?: boolean;
}

export interface PaymentsOverview {
  provider: "system" | "stripe";
  terms: FeeTerms;
  return_window_days: number;
  authorization_days: number;
  countries: string[];
  dashboard_url: string;
  account: null | {
    account_id: string;
    country: string;
    signed_terms: FeeTerms;
    terms_current: boolean;
    status: ConnectStatus;
  };
}

export interface OnboardResult {
  account_id: string;
  status: ConnectStatus;
  onboarding_url: string | null;
}

// The buyer's Stripe payment, on the seller's account (from /market/store/payment).
export interface MarketPaymentSession {
  provider_id: string;
  client_secret: string;
  stripe_account: string;
  amount_cents: number;
  vat?: CartVat | null;
}

// --- VAT (#1008): the treatment Medusa applies to a marketplace cart ---

export type VatKind = "none" | "vat_included" | "reverse_charge";
export type VatReason =
  | "seller_not_registered"
  | "private_buyer"
  | "same_country"
  | "xi"
  | "shipping_country"
  | "vies_unavailable"
  | "seller_vies_invalid"
  | "buyer_vies_invalid";

// Frozen on the cart and the order (metadata.interfacer_vat); the buyer signs it.
export interface CartVat {
  kind: VatKind;
  reason: VatReason | null;
  rate_bps: number | null;
  seller_vat: string | null;
  buyer_vat: string | null;
  vies: {
    seller_check_id: string | null;
    buyer_check_id: string | null;
    request_identifier: string | null;
    checked_at: string | null;
  } | null;
  lines: {
    variant_id: string;
    quantity: number;
    unit_gross_cents: number;
    unit_net_cents: number;
    unit_vat_cents: number;
    unit_charged_cents: number;
  }[];
  gross_cents: number;
  net_cents: number;
  vat_cents: number;
  charged_cents: number;
}

// The seller's VAT registration and the one rate their prices include.
export interface SellerTaxProfile {
  vat_registered: boolean;
  vat_number: string | null;
  vat_rate_bps: number | null;
}

export interface TaxProfileView {
  profile:
    | (SellerTaxProfile & {
        signed_at: string;
        vies: { valid: boolean | null; checked_at: string; request_identifier: string | null } | null;
      })
    | null;
}

// --- approval to sell ---

export type SellerApprovalStatus = "none" | "pending" | "approved" | "rejected";

// Where the signed-in person stands. note: their own message while pending,
// the administrator's reason after an answer.
export interface SellerApprovalView {
  required: boolean;
  status: SellerApprovalStatus;
  note: string | null;
  updated_at: string | null;
  is_admin: boolean;
  /** Persons who answer requests: told about a new one through the inbox. */
  admins: string[];
}

// What an administrator sees of each person who asked.
export interface SellerApproval {
  person_id: string;
  person_name: string | null;
  status: Exclude<SellerApprovalStatus, "none">;
  revision: number;
  note: string | null;
  actor_person_id: string | null;
  updated_at: string;
}

export interface SellerDecision {
  person_id: string;
  /** The revision the administrator saw: a newer one refuses the answer. */
  revision: number;
  decision: "approve" | "reject";
  reason: string;
}

// --- after-sale (cancellations, returns, refunds) ---

export type CaseKind = "cancellation" | "return";
export type CaseStatus = "requested" | "accepted" | "rejected" | "withdrawn" | "returned" | "refunded";
export type Eligibility = { ok: true } | { ok: false; reason: string };

export interface AfterSaleCase {
  id: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: string;
  seller_note: string | null;
  created_at: string;
  responded_at: string | null;
  returned_at: string | null;
  closed_at: string | null;
}

export interface MarketRefund {
  id: string;
  case_id: string | null;
  amount_cents: number;
  reason: string;
  status: "pending" | "done" | "failed";
  created_at: string;
}

export interface AfterSaleView {
  order_id: string;
  role: "buyer" | "seller";
  kind: "stock" | "build";
  provider: string;
  counterpart_person_id: string;
  paid_cents: number;
  refunded_cents: number;
  canceled: boolean;
  captured: boolean; // Stripe stock: false until the delivery charges it
  milestone_at: string | null;
  return_until: string | null;
  can: { cancellation?: Eligibility; return?: Eligibility; refund?: boolean };
  cases: AfterSaleCase[];
  refunds: MarketRefund[];
}

export interface OpenCase {
  id: string;
  order_id: string;
  kind: CaseKind;
  status: CaseStatus;
  reason: string;
  created_at: string;
}

export interface StoreVariant {
  id: string;
  inventory_quantity?: number;
  manage_inventory?: boolean;
  calculated_price?: { calculated_amount?: number };
}

export interface StoreProduct {
  id: string;
  title: string;
  metadata: { interfacer_resource_id?: string; interfacer_dpp_id?: string };
  variants: StoreVariant[];
}

export interface Design {
  id: string;
  name: string;
  origin_dpp_id?: string | null;
  requirements: unknown;
}

export interface Quote {
  id: string;
  total_price_cents: number;
  quantity: number;
  provider_person_id: string;
  [k: string]: unknown;
}

export interface MatchEntry {
  service: ServiceData;
  quote: Quote;
  // Live: the maker's listed lead time for this design (null when standalone).
  listing?: { lead_days: number | null };
}

export interface RejectedEntry {
  service: ServiceData;
  reason: string;
}

export interface MatchResult {
  matches: MatchEntry[];
  rejected: RejectedEntry[];
}

export interface OrderItem {
  id: string;
  title?: string;
  product_title?: string;
  quantity?: number;
  unit_price?: number;
  metadata?: Record<string, unknown> | null;
}

export interface Order {
  id: string;
  display_id?: number;
  created_at?: string;
  total?: number;
  currency_code?: string;
  metadata?: Record<string, unknown> | null;
  items?: OrderItem[];
  shipping_address?: Partial<ShippingAddress> | null;
  status?: string;
  payment_collections?: Array<{
    payments?: Array<{ amount?: number; captured_at?: string | null; canceled_at?: string | null }>;
  }>;
  [k: string]: unknown;
}

export interface ShippingAddress {
  first_name: string;
  last_name: string;
  address_1: string;
  city: string;
  postal_code: string;
  country_code: string;
  phone?: string;
}

// A business buyer's billing address (#961): Medusa's native address, the
// company in `company` and the VAT number in `metadata.vat_number`. Medusa
// copies it onto the order and the buyer signs it with the order.
export interface BillingAddress {
  first_name: string;
  last_name: string;
  company: string;
  address_1: string;
  city: string;
  postal_code: string;
  country_code: string;
  metadata: { vat_number: string };
}

// What the checkout puts on the cart: where it goes and, for a business buyer,
// the billing address (null clears an earlier one).
export type CheckoutAddress = ShippingAddress & { billing?: BillingAddress | null };

// A business buyer as the seller sees it (medusa: buyerDetails).
export interface BusinessBuyer {
  company: string;
  vat_number: string;
  first_name: string;
  last_name: string;
  address_1: string;
  postal_code: string;
  city: string;
  country_code: string;
}

export interface BuyerDetails {
  delivery: Partial<ShippingAddress> | null;
  business: BusinessBuyer | null;
}

export interface Receipt {
  id: string;
  action: string;
  provider_id: string;
  receiver_id: string;
  resource_id: string;
  dpp_id: string;
  quantity: number;
  has_point_in_time: string;
  service_id?: string;
  // Id of the final live Zenflows transfer/handover (also after build production).
  zenflows_event_id?: string | null;
  // Durable outbox state; absent = local-only receipt (standalone or pre-outbox).
  zenflows_sync?: ZenflowsSync;
  [k: string]: unknown;
}

export interface ZenflowsSync {
  id: string;
  status: "pending" | "done" | "blocked";
  attempts: number;
  last_error: string | null;
  inflight_step: "process" | "create" | "transfer" | null;
  next_attempt_at: string | null;
  process_id: string | null;
  resource_id: string | null;
  creation_event_id: string | null;
  transfer_event_id: string | null;
}

// Per-journey purchase state, persisted by the page (localStorage or React state).
export interface JourneyState {
  cartId?: string;
  orderId?: string;
  clientSecret?: string; // Stripe: the PaymentIntent being confirmed (survives a bank redirect)
  stripeAccount?: string; // Stripe: the seller's account the PaymentIntent lives on
  authorized?: boolean; // Stripe: the buyer confirmed the payment (not yet captured)
  paid?: boolean; // the order is placed and its payment step done
  captured?: boolean; // charged (Stripe products: only at delivery)
  receipt?: Receipt;
  quantity?: number; // stock: the units in the cart's single line
  amountCents?: number; // Stripe: what the opened payment charges (the net under reverse charge)
}

export type Result<T> = { ok: true; data: T } | { ok: false; reason: string };

// A refusal carrying the upstream `reason` (e.g. demo_cart_required,
// passport_binding_mismatch, local_storefront_only) so the UI can show it.
export class MarketError extends Error {
  reason: string;
  status: number;
  constructor(reason: string, status: number, message?: string) {
    super(message || reason);
    // Preserve the prototype chain under the repo's ES5 target, where
    // `extends Error` otherwise breaks `instanceof MarketError`.
    Object.setPrototypeOf(this, MarketError.prototype);
    this.name = "MarketError";
    this.reason = reason;
    this.status = status;
  }
}

// --- live sellers (Zenflows-registered owners) ---

export type CatalogKind = "design" | "service";

export interface Requirements {
  process: string[];
  materials: string[];
  max_dimensions_mm: { x: number; y: number; z: number };
  tolerance_mm: number;
  quantity: number;
}
export interface Capabilities {
  processes: string[];
  materials: string[];
  build_volume_mm: { x: number; y: number; z: number };
  min_tolerance_mm: number;
}
export type CatalogDocument =
  | { schema_version: "interfacer-build-requirements-v1"; requirements: Requirements }
  | {
      schema_version: "interfacer-fabrication-capabilities-v1";
      capabilities: Capabilities;
      base_price_eur: number;
      per_unit_price_eur: number;
      location: { country_code: string; city: string };
    };

// A registered fabrication service as matching sees it (live: from the catalog).
export interface ServiceData {
  id: string;
  name: string;
  provider_person_id: string;
  capabilities: Capabilities;
  base_price_eur: number;
  per_unit_price_eur: number;
  location: { country_code: string; city: string };
}

export interface LiveDesign {
  id: string;
  name: string;
  origin_dpp_id: string | null;
  requirements: Requirements;
}

export interface LiveCatalog {
  live: boolean;
  designs: LiveDesign[];
  services: ServiceData[];
  excluded: Array<{ kind: CatalogKind; resource_id: string; name: string; reason: string }>;
}

// "My service builds this design for setup + per piece, ready in N days".
export interface BuildListingParams {
  service_id: string;
  design_id: string;
  base_price_eur: number;
  per_unit_price_eur: number;
  lead_days: number;
  active: boolean;
}

export interface BuildListing {
  id: string;
  service_id: string;
  service_name: string;
  provider_person_id: string;
  location: { country_code: string; city: string };
  design_id: string;
  design_name: string;
  base_price_eur: number;
  per_unit_price_eur: number;
  lead_days: number;
  quantity: number;
  total_eur: number | null;
  active: boolean;
  compatible: boolean;
  revision: number;
}

export interface CatalogEntry {
  id: string;
  kind: CatalogKind;
  zenflows_resource_id: string;
  revision: number;
  resource_name: string;
  document: CatalogDocument;
  created_at?: string;
}

// Units of a stock listing (medusa: the listing's inventory level). Reserved
// units are paid for and not yet handed over; delivered units leave the stock.
export interface ListingStock {
  stocked: number;
  reserved: number;
  available: number;
}

export interface ListingBinding {
  id: string;
  catalog_resource_id: string;
  source_dpp_id: string;
  seller_agent_id: string;
  medusa_product_id: string;
  medusa_variant_id: string;
  policy_version: string;
  offer?: OfferKind;
  // null until the listing's checkout is set up; absent on older servers.
  stock?: ListingStock | null;
}

// medusa POST market/listings/:id/stock: the stock after the change, and for a
// live listing the most that can be on sale (Zenflows on-hand less reserved).
export interface StockChange extends ListingStock {
  listing_id: string;
  changed: boolean;
  max_available?: number;
}

export interface SellerOrder {
  id: string;
  status: string;
  created_at?: string;
  captured: boolean;
  kind: "stock" | "build";
  // stock orders: a product's units or a service sold on its own.
  offer?: OfferKind;
  listing_id?: string;
  resource_id?: string;
  quote_id?: string;
  design_id?: string;
  service_id?: string;
  quantity?: number;
  total_eur?: number;
  receipt: Receipt | null;
  // Stripe stock orders are authorized (paid) but charged at delivery, by capture_by.
  paid?: boolean;
  capture_by?: string;
  // Refunds done on this order (medusa: refunded_eur).
  refunded_eur?: number;
  open_case?: OpenCase | null;
  // Where to ship and, for a business buyer, whom to invoice.
  buyer?: BuyerDetails;
  // The VAT treatment of the sale (#1008); null for orders placed before it.
  vat?: CartVat | null;
}

export interface SellerDashboard {
  person: string;
  listings: ListingBinding[];
  catalog: CatalogEntry[];
  orders: SellerOrder[];
  cases?: OpenCase[];
}

// A Zenflows resource the signed-in person is accountable for (from the SDK).
export interface OwnedResource {
  id: string;
  name: string;
  conformsTo: { id: string; name: string };
  onhandQuantity?: { hasNumericalValue: number | string };
}
