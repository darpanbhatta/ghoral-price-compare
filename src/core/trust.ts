// Seller trust — an eligibility gate, never a ranking boost. If trust nudged
// rank it would quietly favour big established retailers, which is the bias
// against small shops we exist to remove. So it can only exclude a scam or
// annotate an offer — never reorder what remains.
import type { Offer, Seller } from './types';

const UNRATED_NEUTRAL = 0.55; // a new shop with no reviews isn't a scam, just new

export interface SellerAssessment {
  score: number;
  eligible: boolean;
  flags: string[];
}

export function assessSeller(seller: Seller): SellerAssessment {
  const flags: string[] = [];
  let score: number;

  if (seller.rating == null || !seller.ratingCount) {
    score = UNRATED_NEUTRAL;
    flags.push('unrated');
  } else {
    const normalized = Math.max(0, Math.min(1, (seller.rating - 2.5) / 2.5));
    const weight = Math.min(1, Math.log10(seller.ratingCount + 1) / 3);
    score = UNRATED_NEUTRAL + (normalized - UNRATED_NEUTRAL) * weight;
    // A star rating is a PRODUCT signal, not a seller one. Amazon's search
    // results are attributed to the "amazon" seller with the listing's rating —
    // gating on it below 3.5 silently hid the real competitor price (the
    // Toleriane Face/Mattes listings vanished from the comparison). Only an
    // independent third-party reseller can be excluded on rating; a retailer's
    // or marketplace's own listing never is.
    if (seller.isIndependent && seller.rating < 3.5 && seller.ratingCount >= 20)
      flags.push('low_rating');
  }

  if (seller.isIndependent) flags.push('independent');
  return { score: Number(score.toFixed(3)), eligible: !flags.includes('low_rating'), flags };
}

export interface EligibilityContext {
  medianLandedCents: number | null;
}

export interface EligibilityVerdict {
  eligible: boolean;
  reason?: string;
  flags: string[];
}

export function checkEligibility(
  offer: Offer,
  landedCents: number,
  ctx: EligibilityContext,
): EligibilityVerdict {
  const trust = assessSeller(offer.seller);
  const flags = [...trust.flags];

  if (offer.priceCents == null || offer.priceCents <= 0)
    return { eligible: false, reason: 'no_price', flags };
  if (!trust.eligible) return { eligible: false, reason: 'seller_rating_below_floor', flags };

  // The too-good-to-be-true trap: a $1,400 laptop at $89 from an unrated seller.
  if (ctx.medianLandedCents && ctx.medianLandedCents > 5000) {
    const ratio = landedCents / ctx.medianLandedCents;
    if (ratio < 0.1)
      return { eligible: false, reason: 'implausible_price', flags: [...flags, 'price_outlier'] };
    if (ratio < 0.35 && trust.flags.includes('unrated')) {
      return {
        eligible: false,
        reason: 'implausible_price_unrated_seller',
        flags: [...flags, 'price_outlier'],
      };
    }
    if (ratio < 0.5) flags.push('unusually_low');
  }

  return { eligible: true, flags };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}
