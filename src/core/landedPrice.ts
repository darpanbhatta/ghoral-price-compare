// Landed price = what actually leaves your bank account: item + shipping to the
// ZIP + estimated tax − coupons.
//
// Ghoral's RANKING is deliberately item-price-only (see rank.ts): shipping and
// tax depend on a destination the extension never asks for. The landed total is
// still computed and attached to every offer, because a shopper comparing two
// sellers wants to see the delivered figure even when it isn't the sort key.

import { estimateTax } from './tax';
import type { LandedPrice } from './types';

// When shipping isn't disclosed we do NOT fabricate a number. Inventing a fee
// once made the very item a shopper was looking at appear pricier than its own
// page ($35 shown as $42.99). Instead the total reflects the known price, the
// offer is flagged `shippingEstimated`, and the rank tiebreaker keeps it just
// behind an equal offer that actually promises free shipping.

export interface LandedPriceInput {
  priceCents: number;
  currency?: string;
  shippingCents?: number | null;
  freeShipOverCents?: number | null;
  couponOffCents?: number | null;
  zip?: string;
}

export function computeLandedPrice(input: LandedPriceInput): LandedPrice {
  const { priceCents, currency = 'USD', zip } = input;

  const coupon = Math.max(0, Math.min(input.couponOffCents || 0, priceCents));
  const discounted = priceCents - coupon;

  let shippingCents: number;
  let shippingEstimated: boolean;

  if (input.freeShipOverCents != null && discounted >= input.freeShipOverCents) {
    shippingCents = 0;
    shippingEstimated = false;
  } else if (input.shippingCents != null) {
    shippingCents = Math.max(0, input.shippingCents);
    shippingEstimated = false;
  } else {
    // Unknown — don't add a phantom fee. Total = known price; flag it so the
    // rank tiebreaker still favours a disclosed free-shipping offer at a tie.
    shippingCents = 0;
    shippingEstimated = true;
  }

  const tax = estimateTax(discounted + shippingCents, zip);

  return {
    itemCents: priceCents,
    shippingCents,
    shippingEstimated,
    taxCents: tax.cents,
    taxEstimated: tax.estimated,
    couponCents: coupon,
    totalCents: discounted + shippingCents + tax.cents,
    currency,
    zip,
  };
}

/**
 * Convenience wrapper. Returns `null` rather than a NaN total when the price is
 * unknown — a JS-heavy PDP routinely paints its title before its price, and a
 * `$NaN` baseline row is worse than an honest "Price unavailable".
 */
export function landedFromOffer(
  offer: {
    priceCents?: number | null;
    currency?: string;
    shippingCents?: number | null;
    freeShipOverCents?: number | null;
    couponOffCents?: number | null;
  },
  zip?: string,
): LandedPrice | null {
  if (offer.priceCents == null) return null;
  return computeLandedPrice({
    priceCents: offer.priceCents,
    currency: offer.currency,
    shippingCents: offer.shippingCents,
    freeShipOverCents: offer.freeShipOverCents,
    couponOffCents: offer.couponOffCents,
    zip,
  });
}

export function formatCents(cents: number | null | undefined, currency = 'USD'): string {
  if (cents == null) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}
