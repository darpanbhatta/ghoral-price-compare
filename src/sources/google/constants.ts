// Client-side Google Shopping reader.
//
// Google clusters "the same product across sellers" using GTIN/feed data — far
// more reliably than any title matcher. But that data is rendered client-side
// and Google blocks datacenter/headless fetches (we verified: a plain fetch and
// even a Zyte browser-render come back stripped). The one context that DOES get
// the full page is the shopper's OWN logged-in browser — so we render the
// Shopping results in a background tab of their session and read the tiles.
//
// Each tile already carries the DIRECT merchant product URL (not just Google's
// aclk redirect) plus structured attributes (gender, colorway, material,
// closure, collection) that make our matcher far more accurate than raw titles.
//
// The shape of the read is: open a background tab, let the page do the work in
// the user's session, read the result, close the tab.
//
// This module holds the reader's constants and pure helpers. The rest of the
// reader lives alongside it: clusterCache (session reuse), pageScripts (the
// functions serialized INTO the Google page), debuggerSession (the CDP
// wrappers), responseParsing (network bodies), reader (the render loop), and
// index (the public `search`).

const SHOPPING_MODE = 'udm=28'; // Google's "Shopping" results surface.

// Sellers deliberately kept OUT of the comparison. These marketplaces and
// warehouse clubs are excluded by request, so their offers are never listed
// (a subdomain like business.walmart.com is matched too).
export const EXCLUDED_SELLER_DOMAINS: string[] = [
  'ebay.com',
  'amazon.com',
  'walmart.com',
  'samsclub.com',
  'costco.com',
];
export function isExcludedSeller(domain?: string | null): boolean {
  const host = String(domain || '')
    .toLowerCase()
    .replace(/^www\./, '');
  return EXCLUDED_SELLER_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

// Social networks and video platforms are NEVER a merchant. A Google Shopping
// "seller" row that points at one of these is a video/social result that leaked
// into the panel — especially now the reader keeps expanding "More stores" — so
// it is rejected outright, at the source readers and again at tileToOffer.
// Matches the domain and any subdomain (m.youtube.com, l.facebook.com, …).
export const BLOCKED_LINK_DOMAINS: string[] = [
  'youtube.com',
  'youtu.be',
  'instagram.com',
  'facebook.com',
  'fb.com',
  'fb.watch',
  'fbcdn.net',
  'tiktok.com',
  'vimeo.com',
  'dailymotion.com',
  'twitter.com',
  'x.com',
  'pinterest.com',
  'snapchat.com',
  'reddit.com',
  'threads.net',
  'twitch.tv',
];
export function isBlockedLinkDomain(domain?: string | null): boolean {
  const host = String(domain || '')
    .toLowerCase()
    .replace(/^www\./, '');
  return BLOCKED_LINK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}
export const GOOGLE_READER_TAB_STORAGE_KEY = 'ghoralGoogleShoppingReaderTabIds';
export const GOOGLE_CLUSTER_CACHE_KEY = 'ghoralGoogleShoppingClusterCache';
export const GOOGLE_CLUSTER_CACHE_TTL_MS = 5 * 60 * 1000;
export const GOOGLE_CLUSTER_CACHE_LIMIT = 12;

// Verbose reader diagnostics. The seller-collection loop polls Google every
// ~175ms, and the merchant-host/sample dump it logs re-parses every captured
// network body with regex on each pass — pure overhead on a normal run, only
// worth paying while reverse-engineering a new Google Shopping layout. Flip to
// true when you need that detail in the service-worker console.
export const GSHOP_DEBUG = false;
export function shoppingUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}&${SHOPPING_MODE}&gl=us&hl=en`;
}

export function cacheKeyFor(query: string, targetTitle?: string | null): string {
  return `${String(targetTitle || query || '')} ${String(query || '')}`
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 240);
}
