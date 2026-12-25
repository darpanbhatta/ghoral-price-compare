// Session cache for a completed comparison.
//
// The key identifies the PRODUCT, nothing volatile — see productCacheKey.

import { extractStyleCode } from '../core/fashion';
import { normalizeText } from '../core/normalize';
import { PRODUCT_CACHE_KEY, PRODUCT_CACHE_TTL_MS } from './constants';
import type { ComparisonResult, DetectedProduct } from '../core/types';

interface CacheEntry {
  createdAt: number;
  result: ComparisonResult;
}

export function productCacheKey(product: DetectedProduct): string {
  const styleCode = extractStyleCode(
    [product?.mpn, product?.url, product?.title].filter(Boolean).join(' '),
  );
  if (styleCode) return `style:${styleCode}`;
  const url = String(product?.url || '')
    .split('?')[0]
    .split('#')[0]
    .replace(/\/$/, '');
  if (url) return `url:${url}`;
  return `title:${normalizeText(product?.brand || '')}|${normalizeText(product?.title || '')}`;
}

// Cache a comparison only once the source page's price is known. Identity is the
// key (stable across re-clicks), so without this a result captured while a SPA
// had not yet painted its price would replay "Price unavailable" for the whole
// TTL; skipping the cache lets the next click read the price and try again.
export function cacheIfPriced(
  key: string,
  result: ComparisonResult,
  product: DetectedProduct,
): void {
  if (product?.priceCents == null) return;
  void cacheProductResult(key, result);
}

export async function readProductCache(key: string): Promise<ComparisonResult | null> {
  if (!key) return null;
  try {
    const stored = await chrome.storage.session.get(PRODUCT_CACHE_KEY);
    const entry = (stored[PRODUCT_CACHE_KEY] as Record<string, CacheEntry> | undefined)?.[key];
    return entry && Date.now() - entry.createdAt < PRODUCT_CACHE_TTL_MS ? entry.result : null;
  } catch {
    return null;
  }
}

export async function cacheProductResult(key: string, result: ComparisonResult): Promise<void> {
  if (!key || !result.groups.length) return;
  try {
    const stored = await chrome.storage.session.get(PRODUCT_CACHE_KEY);
    const current = (stored[PRODUCT_CACHE_KEY] as Record<string, CacheEntry> | undefined) ?? {};
    const retained = Object.fromEntries(
      Object.entries(current)
        .filter(
          ([, entry]) => entry?.createdAt && Date.now() - entry.createdAt < PRODUCT_CACHE_TTL_MS,
        )
        .slice(-15),
    );
    retained[key] = { createdAt: Date.now(), result };
    await chrome.storage.session.set({ [PRODUCT_CACHE_KEY]: retained });
  } catch {
    /* caching must never delay a comparison */
  }
}
