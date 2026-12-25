// The domain model, in one place.
//
// Three shapes matter and are easy to confuse, so they are named separately:
//
//   DetectedProduct — what the content script read off the page the shopper is
//                     on. Every field is best-effort; a JS-heavy PDP can paint
//                     a title before it paints a price.
//   Offer           — a candidate listing from a source (a Google Shopping
//                     seller row, or the source page turned into a baseline).
//   PresentedOffer  — an Offer that survived matching, eligibility, and
//                     ranking. This is the only shape the panel renders.

/** Department. A hard variant for apparel and footwear. */
export type Audience = 'men' | 'women' | 'youth';

/** How confident we are that a candidate is the same product as the target. */
export type MatchTier = 'source' | 'gtin' | 'mpn' | 'google_cluster' | 'fuzzy';

/** Fashion vertical. `null` means "we could not tell", never "apparel". */
export type FashionCategory = 'cleats' | 'shoes' | 'apparel' | 'jewelry' | 'accessories';

/**
 * Structured attributes pulled out of a title/description. Anything present
 * here is treated as a HARD variant: a firm-ground cleat never merges with its
 * turf version, and a men's hoodie never merges with the women's cut.
 */
export interface ProductAttributes {
  style_code?: string;
  surface?: string;
  cleat_tier?: string;
  garment?: string;
  audience?: Audience;
  athlete?: string;
  color?: string;
  capacity?: string;
  /** Screen/device dimension. A hard variant; apparel sizing is not. */
  size?: string;
  /** Apparel sizing. Deliberately NOT a variant splitter — S and L are one product. */
  fit_size?: string;
  [key: string]: string | undefined;
}

export interface DetectedProduct {
  title: string;
  url?: string;
  domain?: string;
  brand?: string;
  mpn?: string;
  gtin?: string;
  description?: string;
  imageUrl?: string;
  audience?: Audience | null;
  priceCents?: number | null;
  currency?: string;
  /** `null` = unknown. Never assume in stock from the presence of a price. */
  availability?: boolean | null;
  breadcrumbs?: string | null;
  category?: string;
  /** Set by the page reader: is this a product page at all? */
  isProduct?: boolean;
  /** The request came from ghoralai.com, not from a storefront. */
  fromWebsite?: boolean;
  /** Skip the session cache — the shopper pressed "Compare again". */
  forceFresh?: boolean;
}

export interface Seller {
  slug: string;
  name: string;
  domain: string;
  isMarketplace?: boolean;
  isIndependent?: boolean;
  rating?: number | null;
  ratingCount?: number | null;
  trust?: number | null;
}

export interface LandedPrice {
  itemCents: number;
  shippingCents: number;
  shippingEstimated: boolean;
  taxCents: number;
  taxEstimated: boolean;
  couponCents: number;
  totalCents: number;
  currency: string;
  zip: string | undefined;
}

export interface Offer {
  offerId?: string;
  /** Stable per-source id, used to dedupe the same listing across reads. */
  sourceOfferId?: string;
  title: string;
  url: string;
  outboundUrl?: string;
  imageUrl?: string;
  brand?: string;
  gtin?: string;
  mpn?: string;
  /** Whatever the source handed us, kept for matching but never rendered. */
  raw?: { description?: string; source?: string };
  attributes?: ProductAttributes;
  priceCents: number | null;
  currency: string;
  shippingCents?: number | null;
  freeShipOverCents?: number | null;
  couponOffCents?: number | null;
  condition?: string;
  inStock?: boolean | null;
  /** The price came from a surface we could not fully verify. */
  priceUnverified?: boolean;
  landed?: LandedPrice | null;
  matchConfidence?: number;
  matchTier?: MatchTier;
  rankReason?: string;
  seller: Seller;
  rank?: number;
}

/** An offer that has been matched, priced, and ranked. */
export interface PresentedOffer extends Offer {
  offerId: string;
  priceCents: number;
  matchConfidence: number;
  matchTier: MatchTier;
  rank: number;
}

/** The product identity a group of offers agrees on. */
export interface GroupItem {
  id?: string;
  title: string;
  brand?: string;
  model?: string;
  gtin?: string;
  mpn?: string;
  imageUrl?: string;
  attributes: ProductAttributes;
}

export interface OfferGroup {
  item: GroupItem;
  /**
   * Ranked offers. Typed as `Offer`, not `PresentedOffer`, for one reason: the
   * source-only group carries the page the shopper is viewing even when its
   * price never resolved, and the panel renders that as "Price unavailable"
   * rather than pretending it is a $0 item.
   */
  offers: Offer[];
  relevance: number;
  bestLandedCents: number | null;
  offerCount: number;
  independentCount: number;
  /** Diagnostics only: near-miss candidates that did not clear the gate. */
  similarCount?: number;
}

/** Per-source coverage, so "no match" is auditable instead of a dead end. */
export interface SourceReport {
  source: string;
  name: string;
  status: 'ok' | 'empty' | 'error' | 'blocked' | 'timeout' | 'cooldown' | 'found_no_match';
  error?: string | null;
  offers: number;
  samples?: SourceSample[];
  tookMs: number;
}

export interface SourceSample {
  title: string;
  brand?: string | null;
  capacity?: string | null;
  priceCents?: number | null;
  rating?: number | null;
  ratingCount?: number;
  url?: string;
}

/** Which engine produced a comparison. Surfaced in logs and diagnostics. */
export type ComparisonEngine =
  | 'google-shopping'
  | 'google-reader-unavailable'
  | 'google-empty'
  | 'not-fashion'
  | 'region-unsupported'
  | 'reader-disabled'
  /** Google challenged the session with a CAPTCHA. */
  | 'google-rate-limited';

export interface ComparisonResult {
  groups: OfferGroup[];
  sources: SourceReport[];
  category: string;
  tookMs: number;
  engine: ComparisonEngine;
  query?: string;
  cached?: boolean;
  /** Present when the comparison could not run. The panel renders it verbatim. */
  error?: string;
  /** The comparison succeeded, but with degraded seller data. */
  readerWarning?: string;
  /** The page's content script predates the running worker; reload required. */
  requiresReload?: boolean;
  /** The reader needs the optional `debugger` permission before it can run. */
  requiresPermission?: boolean;
}
