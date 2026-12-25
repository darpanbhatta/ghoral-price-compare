// Timings, keys, and origins for the service worker.

/** The running build. A content script from an older build is refused. */
export const EXTENSION_BUILD = chrome.runtime.getManifest().version;

/**
 * Origins allowed to ask for a comparison through the companion bridge. The
 * Vite dev server is included only in a development build, matching the host
 * permissions manifest.config.ts emits — a production zip trusts ghoralai.com
 * and nothing else.
 */
export const GHORAL_WEB_ORIGINS = new Set(
  import.meta.env.DEV
    ? ['https://ghoralai.com', 'https://www.ghoralai.com', 'http://localhost:5173']
    : ['https://ghoralai.com', 'https://www.ghoralai.com'],
);

/** Per-attempt budget for ONE product card's read. */
export const GOOGLE_SHOPPING_TIMEOUT_MS = 12_000;
/**
 * Hard ceiling for the whole reader, across every card it opens.
 *
 * Google splits one product's merchants across several cards, and each card
 * costs a full page load to read — so finding every seller genuinely takes tens
 * of seconds. This must stay ABOVE the reader's own READER_BUDGET_MS
 * (sources/google/index.ts); a result that arrives after this deadline is
 * discarded outright rather than shown late.
 */
export const GOOGLE_SHOPPING_TOTAL_MS = 30_000;

export const PRODUCT_CACHE_TTL_MS = 5 * 60 * 1000;
export const PRODUCT_CACHE_KEY = 'ghoral.productComparisonCache';
export const GOOGLE_READER_TAB_STORAGE_KEY = 'ghoralGoogleShoppingReaderTabIds';
