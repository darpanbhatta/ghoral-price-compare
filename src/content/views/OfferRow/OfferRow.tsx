import type { Offer } from '../../../core/types';
import { money } from '../shared/money';

export interface OfferRowProps {
  offer: Offer;
  /** The cheapest row in the group. Gets the "Best deal" chip and green rail. */
  isBest: boolean;
  /** This row is the store the shopper is already on. */
  isSource: boolean;
}

/**
 * One seller. Item price ONLY — shipping and tax are deliberately excluded
 * from both the number shown and the ranking that produced this order, because
 * Ghoral never asks for a delivery address.
 */
export function OfferRow({ offer, isBest, isSource }: OfferRowProps) {
  const priceLabel =
    offer.priceCents == null ? 'Price unavailable' : money(offer.priceCents, offer.currency);

  return (
    <a
      className={`g-row${isBest ? ' g-row-best' : ''}`}
      href={offer.outboundUrl || offer.url}
      target="_blank"
      rel="noopener nofollow"
    >
      <div className="g-row-main">
        <div className="g-seller">
          {offer.seller.name}
          {isBest && <span className="g-best">Best deal</span>}
          {isSource && <span className="g-here">This page</span>}
        </div>
      </div>
      <div className="g-row-price">
        <div className="g-total">{priceLabel}</div>
      </div>
    </a>
  );
}
