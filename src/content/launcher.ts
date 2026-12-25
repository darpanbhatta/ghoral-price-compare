// The launcher: decide whether this page is a product page, and show the mark.
//
// It deliberately does not scrape anything for comparison — scraping starts
// only after the shopper presses the mark. The "is this a product page?" check
// is cheap and store-agnostic: it reads the structured signals a product page
// already publishes for Google and Facebook, not per-retailer selectors, so a
// store never has to be on a list for the mark to appear.

import { createElement } from 'react';
import { createShadowMount } from './mount';
import { DeerButton } from './views/DeerButton/DeerButton';
import deerButtonCss from './views/DeerButton/DeerButton.css?inline';

const jsonLdHasProduct = (node: unknown, depth = 0): boolean => {
  if (!node || typeof node !== 'object' || depth > 6) return false;
  if (Array.isArray(node)) return node.some((item) => jsonLdHasProduct(item, depth + 1));
  const record = node as Record<string, unknown>;
  const type = record['@type'];
  const isProduct =
    type === 'Product' ||
    type === 'ProductGroup' ||
    (Array.isArray(type) && type.some((t) => t === 'Product' || t === 'ProductGroup'));
  if (isProduct) return true;
  return (
    jsonLdHasProduct(record['@graph'], depth + 1) || jsonLdHasProduct(record.mainEntity, depth + 1)
  );
};

function isProductPage(): boolean {
  // 1. Product JSON-LD — the strongest, most portable signal.
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      if (jsonLdHasProduct(JSON.parse(script.textContent || 'null'))) return true;
    } catch {
      // Malformed JSON-LD is common; fall through to the other signals.
    }
  }
  // 2. Open Graph / product meta tags.
  const ogType =
    document.querySelector('meta[property="og:type"]')?.getAttribute('content')?.toLowerCase() ||
    '';
  if (ogType === 'product' || ogType === 'product.item' || ogType === 'og:product') return true;
  if (
    document.querySelector(
      'meta[property="product:price:amount"], meta[property="og:price:amount"], meta[itemprop="price"]',
    )
  )
    return true;
  // 3. schema.org Product microdata.
  if (document.querySelector('[itemtype*="schema.org/Product" i]')) return true;
  // 4. Heuristic fallback for pages with none of the above: a price AND an
  //    add-to-cart control. Requiring both keeps the mark off category grids
  //    (many prices, no single cart) and off non-shopping pages.
  const text = (document.body?.innerText || '').slice(0, 20000);
  const hasPrice = /(?:[$£€]\s?\d|\d[\d,]*\.\d{2}\s?(?:USD|EUR|GBP))/.test(text);
  if (!hasPrice) return false;
  return [
    ...document.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"], a'),
  ]
    .slice(0, 400)
    .some((el) =>
      /\badd to (cart|bag|basket)\b/i.test(
        el.innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '',
      ),
    );
}

function launchCompare(): Promise<string | null> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: 'GHORAL_LAUNCH_COMPARE' },
      (response: { ok?: boolean; error?: string } | undefined) => {
        if (chrome.runtime.lastError || !response?.ok) {
          resolve(response?.error || 'Try again');
          return;
        }
        resolve(null);
      },
    );
  });
}

/** Mounts the mark and keeps its visibility in sync with the current page. */
export function startLauncher(): void {
  const logoUrl = (() => {
    try {
      return chrome.runtime.getURL('logo-deer.png');
    } catch {
      return '';
    }
  })();

  const mount = createShadowMount({
    id: 'ghoral-launcher',
    // Hidden until the page is confirmed to be a product page (see refresh()).
    hostStyle: 'all:initial;position:fixed;z-index:2147483646;right:16px;top:44%;display:none;',
    css: [deerButtonCss],
  });
  mount.render(createElement(DeerButton, { logoUrl, onCompare: launchCompare }));

  const refresh = () => {
    mount.host.style.display = isProductPage() ? '' : 'none';
  };

  // First evaluation, then a few retries: PDPs on single-page-app storefronts
  // render their product data after the initial paint, so one check at load
  // would miss them.
  refresh();
  for (const delay of [700, 1600, 3200, 6000]) setTimeout(refresh, delay);

  // Re-evaluate on SPA route changes. Content scripts can't reliably intercept
  // the page's own history.pushState (separate JS world), so watch the URL and
  // back/forward navigation, then re-check after the new view renders.
  let lastUrl = location.href;
  const onNavigate = () => {
    for (const delay of [300, 1200, 2800]) setTimeout(refresh, delay);
  };
  window.addEventListener('popstate', onNavigate);
  // Cheap URL-change poll (a string compare; the heavier isProductPage only
  // runs on load and on navigation). Released when the page goes away so it
  // does not linger for the life of every tab.
  const navPoll = setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      onNavigate();
    }
  }, 900);
  window.addEventListener('pagehide', () => clearInterval(navPoll), { once: true });
}
