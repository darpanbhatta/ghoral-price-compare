// Turning a Google Shopping card into a comparison Offer — and, just as
// importantly, refusing to.
//
// Everything rejected here is rejected for a reason a shopper would recognise:
// it is not a merchant (Google's own tiles, YouTube/Instagram), it is an
// excluded marketplace, or it is a cloaked affiliate redirect that cannot
// possibly point at this product.

import { isBlockedLinkDomain, isExcludedSeller } from './constants';
import type { GoogleTile } from './types';
import type { Offer } from '../../core/types';

export function tileToOffer(tile: GoogleTile): Offer | null {
  if (!tile.priceCents || !tile.domain) return null;
  // Never emit a Google/GStatic "offer" — those are organic tiles with no direct
  // merchant link; they exist only to open the seller cluster, not to link out.
  if (/(^|\.)(google|gstatic)\.com$/.test(tile.domain)) return null;
  // Excluded marketplaces / warehouse clubs (eBay, Amazon, Walmart, Sam's Club,
  // Costco) are never listed as a competing seller.
  if (isExcludedSeller(tile.domain)) return null;
  // Social / video platforms (YouTube, Instagram, Facebook, TikTok, …) are never
  // merchants. Block by the tile's domain AND the actual link host, so a video
  // result can never appear as a seller — this is the authoritative gate.
  if (isBlockedLinkDomain(tile.domain)) return null;
  try {
    if (isBlockedLinkDomain(new URL(tile.url).hostname)) return null;
  } catch {
    return null;
  }
  // A real listing links to a product PAGE. A cloaked spam / affiliate redirect
  // is a bare domain with no path, often just a tracking query
  // ("drmeister.at/?m=168…", "leasybike.nl/?v=482…") — it can't point at this
  // product, so it is never a usable seller. Reject at the source.
  try {
    if (!new URL(tile.url).pathname.replace(/\/+$/, '')) return null;
  } catch {
    return null;
  }
  return {
    sourceOfferId: `gshop|${tile.domain}|${tile.url}`,
    title: tile.title,
    url: tile.url,
    outboundUrl: tile.url, // already the direct merchant PDP — no resolution needed
    imageUrl: tile.imageUrl,
    priceCents: tile.priceCents,
    currency: 'USD',
    condition: 'new',
    inStock: true,
    // Google's structured attributes reinforce the matcher: `gender` is read by
    // productIdentity.audienceFromMetadata, `color` by the variant guard.
    attributes: tile.attributes ?? {},
    seller: {
      // A marketplace can expose several independent merchants in the same
      // Google cluster. Keep those rows distinct instead of collapsing every
      // eBay offer into one generic ebay.com seller.
      slug: `gshop:${tile.domain}:${String(tile.seller || tile.domain)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}`,
      name: tile.seller || tile.domain,
      domain: tile.domain,
      isMarketplace: /amazon|ebay|walmart|etsy/i.test(tile.seller || ''),
      isIndependent: false,
      rating: null,
      ratingCount: null,
    },
    raw: { source: 'google_shopping' },
  };
}
