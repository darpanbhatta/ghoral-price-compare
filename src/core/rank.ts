// The ranker.
//
// NEUTRALITY CONTRACT — read before editing:
//  1. This module imports nothing about monetization and reads no affiliate,
//     commission, or partner data. It only ever receives the fields below.
//  2. Nothing here consults seller identity. No preferred-merchant list, no
//     heuristic that correlates with size. sellerTrust gates eligibility
//     upstream (trust.ts) and gating is symmetric.
//  3. The sort is a total order over shopper-facing facts: what is the listed
//     item price, then how sure are we it's the right item.
// If a change can't be explained to a shopper as "this is a better deal for
// you", it does not belong here.

import { formatCents } from './landedPrice';
import type { LandedPrice, MatchTier } from './types';

/**
 * The ONLY fields the ranker may see. Keeping this deliberately narrow is what
 * makes the neutrality contract above checkable rather than aspirational: a
 * seller name is not in scope, so no rule can reach for one.
 */
export interface RankableOffer {
  offerId: string;
  landed: LandedPrice | null;
  priceCents: number;
  currency: string;
  condition: string;
  inStock?: boolean | null;
  matchConfidence: number;
  matchTier: MatchTier;
  handlingDays: number | null;
}

export interface RankedOffer {
  offer: RankableOffer;
  rank: number;
  reason: string;
}

const COMPARATORS: { name: string; cmp: (a: RankableOffer, b: RankableOffer) => number }[] = [
  // 1. Compare the raw item price only. Shipping and tax vary by destination
  // and are intentionally excluded from Ghoral's deal ranking.
  { name: 'listed_price', cmp: (a, b) => a.priceCents - b.priceCents },
  // 2. Tie: prefer the offer we're more sure is actually this item.
  { name: 'match_confidence', cmp: (a, b) => b.matchConfidence - a.matchConfidence },
  // 3. Then which arrives sooner.
  { name: 'speed', cmp: (a, b) => (a.handlingDays ?? 99) - (b.handlingDays ?? 99) },
  // 4. Deterministic final tie-break so results never shuffle between requests.
  { name: 'stable', cmp: (a, b) => (a.offerId < b.offerId ? -1 : a.offerId > b.offerId ? 1 : 0) },
];

export function compareOffers(a: RankableOffer, b: RankableOffer): number {
  for (const { cmp } of COMPARATORS) {
    const result = cmp(a, b);
    if (result !== 0) return result;
  }
  return 0;
}

export function rankOffers(offers: RankableOffer[]): RankedOffer[] {
  const sorted = [...offers].sort(compareOffers);
  const cheapest = sorted[0]?.priceCents ?? null;
  return sorted.map((offer, i) => ({
    offer,
    rank: i + 1,
    reason: explain(offer, i === 0, cheapest),
  }));
}

function explain(offer: RankableOffer, isTop: boolean, cheapestCents: number | null): string {
  const parts: string[] = [];
  if (isTop) {
    parts.push(`Lowest listed price: ${formatCents(offer.priceCents, offer.currency)}`);
  } else if (cheapestCents != null) {
    parts.push(
      `${formatCents(offer.priceCents - cheapestCents, offer.currency)} more than the lowest listed price`,
    );
  }

  if (offer.matchTier === 'gtin') parts.push('exact barcode match');
  else if (offer.matchTier === 'mpn') parts.push('part-number match');
  else if (offer.matchTier === 'fuzzy')
    parts.push(`${Math.round(offer.matchConfidence * 100)}% match`);

  if (offer.condition && offer.condition !== 'new') parts.push(offer.condition.replace('_', ' '));
  return parts.join(' · ');
}
