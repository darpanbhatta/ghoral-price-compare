// Turning matched offers into the rows the panel renders.
//
// Everything a shopper sees passes through buildGroup: it is where price
// sanity, seller eligibility, per-seller collapsing, and ranking happen. The
// three entry points above it differ only in how much identity work was
// already done for them:
//   buildGoogleClusterGroup — Google already proved the product; trust it.
//   buildTargetGroup        — match each candidate against the viewed page.
//   buildSourceOnlyGroup    — no competitor survived; show the page itself.

import { extractFashionAttributes, extractStyleCode } from '../core/fashion';
import { landedFromOffer } from '../core/landedPrice';
import { hashId } from '../core/normalize';
import { rankOffers } from '../core/rank';
import type { RankableOffer } from '../core/rank';
import { scoreRelevance } from '../core/relevance';
import { resolveOffersAgainstTarget } from '../core/resolve';
import { assessSeller, checkEligibility, median } from '../core/trust';
import type { ResolvedMember, TargetResolution } from '../core/resolve';
import type { Retailer } from '../sources/registry';
import type {
  DetectedProduct,
  FashionCategory,
  MatchTier,
  Offer,
  OfferGroup,
  PresentedOffer,
} from '../core/types';

// Attach fashion attributes to an offer and promote a footwear style code to
// `mpn` so the matcher's part-number tier dedupes it across retailers.
export function enrichFashion(offer: Offer, fashionCategory: FashionCategory | null): Offer {
  // Product URLs often contain the identity word the shortened card title
  // omits (for example `trefoil-essentials-woven-pants`). Include it before
  // extracting apparel garment/audience attributes.
  const attrs = extractFashionAttributes({
    category: fashionCategory,
    title: offer.title,
    description: [offer.raw?.description, offer.url].filter(Boolean).join(' '),
  });
  const merged = { ...offer, attributes: { ...(offer.attributes || {}), ...attrs } };
  if (!merged.mpn && attrs.style_code) merged.mpn = attrs.style_code;
  else if (!merged.mpn) {
    const code = extractStyleCode(offer.title);
    if (code) merged.mpn = code;
  }
  return merged;
}

export function buildGoogleClusterGroup(
  sourceOffer: Offer,
  candidates: Offer[],
  product: DetectedProduct,
  zip?: string,
): OfferGroup | null {
  // The Google product viewer contains many same-store controls (colour
  // swatches, "try it on", base-price links). They are not competing offers.
  // Keep the viewed seller once, and one best verified listing per ordinary
  // merchant domain. Marketplaces retain separate merchant rows.
  const sourceDomain = String(sourceOffer.seller?.domain || '')
    .replace(/^www\./, '')
    .toLowerCase();
  const bestBySeller = new Map<string, Offer>();
  for (const candidate of candidates) {
    const domain = String(candidate.seller?.domain || '')
      .replace(/^www\./, '')
      .toLowerCase();
    if (!domain || domain === sourceDomain) continue;
    const key = candidate.seller?.isMarketplace
      ? `${domain}|${candidate.seller?.slug || candidate.url}`
      : domain;
    const previous = bestBySeller.get(key);
    if (!previous || (candidate.priceCents ?? Infinity) < (previous.priceCents ?? Infinity))
      bestBySeller.set(key, candidate);
  }
  const members: ResolvedMember[] = [
    { offer: sourceOffer, confidence: 1, tier: 'source' },
    ...[...bestBySeller.values()].map((offer) => ({
      offer,
      confidence: 0.99,
      tier: 'google_cluster',
    })),
  ];
  return buildGroup(
    {
      item: {
        title: sourceOffer.title,
        brand: sourceOffer.brand,
        mpn: sourceOffer.mpn,
        gtin: sourceOffer.gtin,
        imageUrl: sourceOffer.imageUrl,
        attributes: sourceOffer.attributes || {},
      },
      members,
      similar: [],
    },
    product,
    zip,
  );
}

export function buildTargetGroup(
  sourceOffer: Offer,
  candidates: Offer[],
  product: DetectedProduct,
  zip?: string,
): OfferGroup[] {
  const resolved = resolveOffersAgainstTarget(sourceOffer, candidates);
  console.log(
    `[ghoral:diag] target="${String(resolved.item?.title || '').slice(0, 50)}" | exact=${resolved.members.length} similar=${resolved.similar.length}`,
  );
  const group = buildGroup(resolved, product, zip);
  if (!group) return [];
  // Preserve low-confidence candidates as diagnostics only. The panel never
  // ranks these against exact offers, but support logs retain the evidence.
  group.similarCount = resolved.similar.length;
  return [group];
}

export function buildSourceOnlyGroup(sourceOffer: Offer): OfferGroup {
  return {
    item: {
      id: `source:${hashId(sourceOffer.url || sourceOffer.title)}`,
      title: sourceOffer.title,
      brand: sourceOffer.brand,
      model: undefined,
      gtin: sourceOffer.gtin,
      mpn: sourceOffer.mpn,
      imageUrl: sourceOffer.imageUrl,
      attributes: sourceOffer.attributes || {},
    },
    // `sourceOffer` is already in the panel's presented-offer shape. Its price
    // may be null for a JS-heavy PDP; the UI renders that as "Price unavailable"
    // instead of pretending the shopper is looking at a zero-dollar item.
    offers: [sourceOffer],
    relevance: 1,
    bestLandedCents: sourceOffer.priceCents ?? null,
    offerCount: 1,
    independentCount: sourceOffer.seller?.isIndependent ? 1 : 0,
  };
}

// The page the user is on is always part of the comparison — it's the baseline
// a competing offer has to beat. The broad-index path returns only its own
// listings, so merge the source in explicitly (and never let a backend listing
// for the same store crowd the real page out).
export function makeSourceOffer(
  product: DetectedProduct,
  sourceRetailer: Retailer | undefined,
  zip?: string,
): Offer | null {
  if (!product?.title) return null;
  // A source price is preferred (it anchors "this page" in the comparison) but
  // NOT required. Without one we still build the offer so it serves as the
  // identity target for matching — otherwise a page whose price failed to
  // extract (common on JS-heavy SPAs like Nike/Amazon) would null the source
  // offer and zero out EVERY path, showing "no results" even when sellers exist.
  const hasPrice = product.priceCents != null;
  // Preserve unknown availability. A price alone is not proof that the
  // selected variant can be purchased.
  const inStock = product.availability == null ? null : product.availability;
  return {
    offerId: `source:${hashId(product.url || product.title)}`,
    sourceOfferId: hashId(`source|${product.url || product.title}`),
    title: product.title,
    url: product.url ?? '',
    outboundUrl: product.url ?? '',
    imageUrl: product.imageUrl,
    brand: product.brand || sourceRetailer?.name,
    gtin: product.gtin,
    mpn: product.mpn,
    raw: { description: product.description },
    attributes: product.audience ? { audience: product.audience } : undefined,
    priceCents: hasPrice ? (product.priceCents ?? null) : null,
    currency: product.currency || 'USD',
    shippingCents: null,
    condition: 'new',
    inStock,
    landed: hasPrice ? landedFromOffer(product, zip) : null,
    matchConfidence: 1,
    matchTier: 'source',
    rankReason: 'The page you are viewing',
    seller: {
      slug: product.domain ?? '',
      name: sourceRetailer?.name || (product.domain ?? ''),
      domain: product.domain ?? '',
      isMarketplace: Boolean(sourceRetailer?.category === 'general'),
      isIndependent: Boolean(sourceRetailer?.independent),
      rating: null,
      ratingCount: null,
      trust: null,
    },
    rank: 0,
  };
}

function buildGroup(
  group: Pick<TargetResolution, 'item' | 'members'> & Partial<TargetResolution>,
  product: DetectedProduct,
  zip?: string,
): OfferGroup | null {
  const eligibleConds = new Set<string>(['new']);
  /** A member that cleared the price filter, with its price narrowed to a number. */
  interface PricedMember {
    m: ResolvedMember;
    offer: Offer & { priceCents: number };
    landed: ReturnType<typeof landedFromOffer>;
  }

  const priced: PricedMember[] = group.members
    // The identity target (the viewed page) may carry no price when the site's
    // price failed to extract; it still anchors matching but can't be ranked, so
    // drop price-less members from the comparison rows rather than showing $0.
    .filter(
      (m): m is ResolvedMember & { offer: Offer & { priceCents: number } } =>
        eligibleConds.has(m.offer.condition || 'new') && m.offer.priceCents != null,
    )
    .map((m) => ({ m, offer: m.offer, landed: landedFromOffer(m.offer, zip) }));

  if (!priced.length) return null;

  // One row per seller: price comparison is price-only, so keep the cheapest
  // listing regardless of inventory metadata.
  const byUrl = new Map<string, PricedMember>();
  for (const entry of priced) {
    const key =
      canonicalOfferUrl(entry.offer.url) ||
      `${entry.offer.seller.domain || ''}|${entry.offer.sourceOfferId || entry.offer.title}`;
    const previous = byUrl.get(key);
    if (!previous || entry.offer.priceCents < previous.offer.priceCents) byUrl.set(key, entry);
  }
  const bySeller = new Map<string, PricedMember>();
  for (const entry of byUrl.values()) {
    const key = entry.offer.seller.slug;
    const cur = bySeller.get(key);
    if (!cur) {
      bySeller.set(key, entry);
      continue;
    }
    const better = entry.offer.priceCents < cur.offer.priceCents;
    if (better) bySeller.set(key, entry);
  }
  const collapsed = [...bySeller.values()];
  const medianPrice = median(collapsed.map((e) => e.offer.priceCents));

  const rankable: RankableOffer[] = [];
  const byId = new Map<string, Offer & { priceCents: number }>();
  for (const { m, offer, landed } of collapsed) {
    // Drop obvious garbage prices (e.g. Instacart listing cleats at $67,577) —
    // an offer wildly above the group median is a feed/data error, never a real
    // deal, and it also skews the median that gates everything else.
    if (medianPrice && offer.priceCents > medianPrice * 8) continue;
    // Google has already established product identity for its seller cluster,
    // but that does not make a malformed price trustworthy. Keep the universal
    // floor/trust/median sanity checks for every engine.
    const elig = checkEligibility(offer, offer.priceCents, { medianLandedCents: medianPrice });
    if (!elig.eligible) continue;
    const offerId = `${offer.seller.slug}:${offer.sourceOfferId}`;
    byId.set(offerId, offer);
    rankable.push({
      offerId,
      landed,
      priceCents: offer.priceCents,
      currency: offer.currency,
      condition: offer.condition || 'new',
      inStock: offer.inStock,
      matchConfidence: m.confidence,
      matchTier: m.tier as MatchTier,
      handlingDays: null,
    });
  }
  if (!rankable.length) return null;

  const ranked = rankOffers(rankable);
  const offers: PresentedOffer[] = ranked.map(({ offer: r, rank, reason }) => {
    // Every ranked id was put in `byId` two loops above, so this cannot miss.
    const raw = byId.get(r.offerId)!;
    return {
      offerId: r.offerId,
      title: raw.title,
      url: raw.url,
      outboundUrl: raw.url, // affiliate decoration deferred; link is clean
      imageUrl: raw.imageUrl,
      gtin: raw.gtin,
      mpn: raw.mpn,
      landed: r.landed,
      priceCents: raw.priceCents,
      currency: raw.currency,
      condition: raw.condition || 'new',
      inStock: raw.inStock,
      matchConfidence: r.matchConfidence,
      matchTier: r.matchTier,
      rankReason: reason,
      seller: {
        slug: raw.seller.slug,
        name: raw.seller.name,
        domain: raw.seller.domain,
        isIndependent: Boolean(raw.seller.isIndependent),
        rating: raw.seller.rating,
        ratingCount: raw.seller.ratingCount,
        trust: assessSeller(raw.seller).score,
      },
      rank,
    };
  });

  const relevance = scoreRelevance(product.title, group.item.title, group.item.brand).score;
  const bestLanded = offers[0]?.priceCents ?? null;

  return {
    item: group.item,
    offers,
    relevance,
    bestLandedCents: bestLanded,
    offerCount: offers.length,
    independentCount: offers.filter((o) => o.seller.isIndependent).length,
  };
}

function canonicalOfferUrl(value?: string | null): string {
  try {
    const url = new URL(String(value ?? ''));
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|gclid$|fbclid$|mc_[ce]id$|ref_?$|source$)/i.test(key))
        url.searchParams.delete(key);
    }
    url.pathname = url.pathname.replace(/\/$/, '');
    return url.toString();
  } catch {
    return String(value || '')
      .replace(/#.*$/, '')
      .replace(/\/$/, '');
  }
}
