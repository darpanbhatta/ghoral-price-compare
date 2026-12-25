// Reading the product off the tab the shopper is actually looking at.
//
// This is deliberately universal: it does not depend on a per-retailer parser
// or on a price being rendered. The injected reader below is serialized into
// the page by chrome.scripting, so — like the Google page scripts — it must be
// entirely self-contained.

import type { Audience, DetectedProduct } from '../core/types';

const TITLE_OVERRIDES: Record<string, string[]> = {
  'amazon.com': ['#productTitle'],
};

export async function readClickedProductTitle(tabId: number): Promise<DetectedProduct | null> {
  const [{ result } = {} as chrome.scripting.InjectionResult<DetectedProduct | null>] =
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: 'ISOLATED',
      args: [TITLE_OVERRIDES],
      func: (overrides: Record<string, string[]>): DetectedProduct | null => {
        const clean = (value: string | number | null | undefined) =>
          String(value || '')
            .replace(/\s+/g, ' ')
            .trim();
        const readMeta = (...keys: string[]): string | null => {
          for (const key of keys) {
            const el = document.querySelector(`meta[property="${key}"], meta[name="${key}"]`);
            const value = clean(el?.getAttribute('content'));
            if (value) return value;
          }
          return null;
        };
        const article = location.pathname.match(/\/([a-z0-9]{5,})\.html?$/i)?.[1];
        const currentUrl = location.href.split('?')[0].replace(/\/$/, '');
        // See detect.ts's LdNode: schema.org graphs have no usable static shape.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const products: Record<string, any>[] = [];
        const collectProducts = (node: unknown): void => {
          if (!node || typeof node !== 'object') return;
          if (Array.isArray(node)) {
            node.forEach(collectProducts);
            return;
          }
          const record = node as Record<string, unknown>;
          const type = record['@type'];
          if (type === 'Product' || (Array.isArray(type) && type.includes('Product')))
            products.push(record);
          if (record['@graph']) collectProducts(record['@graph']);
          if (record.mainEntity) collectProducts(record.mainEntity);
        };
        for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
          try {
            collectProducts(JSON.parse(script.textContent || '{}'));
          } catch {
            /* ignore malformed JSON-LD */
          }
        }
        const product = products.sort((a, b) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const score = (item: Record<string, any>) => {
            let value = 0;
            if (
              String(item.url || '')
                .split('?')[0]
                .replace(/\/$/, '') === currentUrl
            )
              value += 10;
            if (article && new RegExp(`^${article}$`, 'i').test(String(item.sku || item.mpn || '')))
              value += 8;
            if (item.offers) value += 2;
            if (item.name) value += 1;
            return value;
          };
          return score(b) - score(a);
        })[0];
        const host = location.hostname.replace(/^www\./, '');
        const registrable = host.split('.').slice(-2).join('.');
        const domainWord = registrable.split('.')[0];
        // A cart/checkout/nav label is never the product. Amazon, for instance,
        // embeds cart JSON-LD whose Product name is literally "Subtotal".
        const nonProductLabel = (value: string | null | undefined) =>
          /^(subtotal|cart|shopping cart|checkout|your cart|order summary|wishlist|my bag|bag|menu|search)$/i.test(
            clean(value),
          );
        const plausible = (text: string | null | undefined): text is string =>
          Boolean(text) && text!.length >= 3 && text!.length <= 240 && !nonProductLabel(text);
        // Strip a trailing site/brand suffix ("Air Max 90 | Nike" → "Air Max 90"),
        // but ONLY when the tail is the site/brand name — never a department or a
        // genuine hyphenated product word ("Dri-FIT", "Long-Sleeve" are kept).
        const stripSuffix = (text: string | null | undefined): string => {
          const match =
            clean(text).match(/^(.*\S)\s*[|–—·:]\s*([^|–—·:]{2,40})$/) ||
            clean(text).match(/^(.*\S)\s+-\s+([^-]{2,40})$/);
          if (!match) return clean(text);
          const head = match[1].trim();
          const tailWord = match[2]
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
          const looksLikeSite =
            tailWord &&
            domainWord &&
            (tailWord.includes(domainWord) ||
              domainWord.includes(tailWord) ||
              /^(shop|store|official|officialsite|onlinestore|onlineshop)$/.test(tailWord));
          return head.length >= 3 && looksLikeSite ? head : clean(text);
        };
        // Try a list of CSS selectors in order; return the first plausible title.
        const readSelectors = (selectors: string[]): string => {
          for (const selector of selectors) {
            for (const el of document.querySelectorAll(selector)) {
              const text = clean(el.textContent || el.getAttribute('content'));
              if (plausible(text)) return text;
            }
          }
          return '';
        };
        // Title cascade, most authoritative first. Each stage falls through when it
        // yields nothing plausible, so one robust path fits every site:
        //  1. per-site override selector (only sites whose canonical data is wrong)
        //  2. JSON-LD Product name matched to this exact URL/SKU (structured truth)
        //  3. og:title / twitter:title, suffix-stripped — the fullest canonical
        //     product name on most storefronts (carries e.g. the cleat surface a
        //     bare <h1> omits), so it is preferred over on-page headings
        //  4. common PDP heading selectors (the visible product name)
        //  5. the most prominent in-content <h1>
        //  6. the document title, suffix-stripped
        const overrideTitle = readSelectors(overrides[host] ?? overrides[registrable] ?? []);
        const structuredName = clean(product?.name);
        const ogTitle = stripSuffix(readMeta('og:title', 'twitter:title'));
        const pdpHeading = readSelectors([
          '#productTitle',
          '#pdp_product_title',
          '[data-testid="product-title"]',
          '[data-testid="product_title"]',
          '[data-test="product-title"]',
          '[data-auto-id="product-title"]',
          '[data-ui-id="page-title-wrapper"]',
          '[itemprop="name"]',
          'h1.product-title',
          'h1.product-name',
          'h1.product__title',
          'h1.pdp-title',
          '.product-name h1',
          '.product-title h1',
          '.product-detail h1',
          'h1[class*="product" i][class*="title" i]',
          'h1[class*="product" i][class*="name" i]',
        ]);
        const mainHeading = readSelectors(['main h1', '[role="main"] h1', 'article h1', 'h1']);
        const docTitle = stripSuffix(document.title);
        const title =
          overrideTitle ||
          (plausible(structuredName) ? structuredName : '') ||
          (plausible(ogTitle) ? ogTitle : '') ||
          pdpHeading ||
          mainHeading ||
          (plausible(docTitle) ? docTitle : '') ||
          '';
        if (!plausible(title)) return null;
        const offer = Array.isArray(product?.offers) ? product.offers[0] : product?.offers;
        // The manual button can be pressed after a client-rendered PDP has
        // painted its live price but before its JSON-LD catches up. Read the
        // product-detail price surface as well as metadata; otherwise the source
        // row survives with a title but is labelled “Price unavailable”. Keep
        // this selector set deliberately PDP-shaped so a recommendation-card
        // price elsewhere on the page cannot become the baseline.
        const livePriceNode = document.querySelector(
          [
            '[data-testid="currentPrice-container"]',
            '[data-testid="product-price"]',
            '[data-test="product-price"]',
            '[data-test="current-price"]',
            '[data-qa-qualifier="price-amount-current"] data[value]',
            '[data-qa-id="price-container-current"] data[value]',
            '.product-detail-info__price data[value]',
            '[itemprop="price"]',
            '[property="product:price:amount"]',
            'data[data-currency][value]',
          ].join(','),
        );
        const livePrice =
          livePriceNode?.getAttribute('value') ||
          livePriceNode?.getAttribute('content') ||
          livePriceNode?.textContent;
        const rawPrice =
          livePrice ??
          offer?.price ??
          offer?.lowPrice ??
          readMeta('product:price:amount', 'og:price:amount');
        const numericPrice =
          rawPrice == null ? null : Number.parseFloat(String(rawPrice).replace(/[^\d.]/g, ''));
        const availabilityText = String(offer?.availability || offer?.itemAvailability || '')
          .toLowerCase()
          .replace(/\s+/g, '');
        const availability = /outofstock|soldout|unavailable|notinstock/.test(availabilityText)
          ? false
          : /instock|available/.test(availabilityText)
            ? true
            : null;
        // THE CATEGORY TRAIL. "Home / Men / Shoes" — the single strongest
        // department signal, and on most of the allowlist the ONLY one. adidas,
        // Zara, H&M, ASOS, Nordstrom and Foot Locker all omit the department
        // from the product title; Nike is the outlier that includes it. Read
        // structured breadcrumbs first, then the visible breadcrumb nav.
        const readBreadcrumbs = (): string | undefined => {
          const fromList = (node: unknown, depth = 0): string | undefined => {
            if (!node || typeof node !== 'object' || depth > 6) return undefined;
            if (Array.isArray(node)) {
              for (const item of node) {
                const hit = fromList(item, depth + 1);
                if (hit) return hit;
              }
              return undefined;
            }
            const record = node as Record<string, unknown>;
            const type = record['@type'];
            if (
              (type === 'BreadcrumbList' ||
                (Array.isArray(type) && type.includes('BreadcrumbList'))) &&
              Array.isArray(record.itemListElement)
            ) {
              interface Crumb {
                name?: string;
                item?: { name?: string };
              }
              const trail = (record.itemListElement as Crumb[])
                .map((entry) => String(entry?.name || entry?.item?.name || '').trim())
                .filter(Boolean)
                .join(' / ');
              if (trail) return trail.slice(0, 200);
            }
            return fromList(record['@graph'], depth + 1);
          };
          for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
            try {
              const trail = fromList(JSON.parse(script.textContent || 'null'));
              if (trail) return trail;
            } catch {
              // Malformed JSON-LD is common; fall through to the visible nav.
            }
          }
          // Scoped to a breadcrumb element on purpose: scanning the page would
          // pick up the global navigation, which lists every department and
          // would manufacture a false one.
          const nav = document.querySelector<HTMLElement>(
            'nav[aria-label*="readcrumb" i], [class*="readcrumb" i], ol[itemtype*="BreadcrumbList"]',
          );
          if (!nav) return undefined;
          const parts = [...nav.querySelectorAll<HTMLElement>('a, li, span')]
            .map((n) => (n.textContent || '').trim())
            .filter((t) => t && t.length < 40);
          return parts.length ? [...new Set(parts)].join(' / ').slice(0, 200) : undefined;
        };
        const breadcrumbs = readBreadcrumbs();

        // Product titles often omit the department (for example Adidas's
        // "Japan Originals Track Top"), while the PDP presents "Men's" beside
        // the title. Read that local product panel and structured metadata only;
        // never scan the entire page, because its global navigation contains all
        // three departments and would manufacture a false gender.
        const productHeading = document.querySelector(
          '#productTitle, [data-test="product-title"], [data-testid="product-title"], [itemprop="name"], h1',
        );
        const audienceText = [
          product?.gender,
          product?.audience?.suggestedGender,
          product?.audience?.name,
          readMeta('product:gender', 'og:gender'),
          productHeading?.parentElement?.innerText,
          productHeading?.parentElement?.parentElement?.innerText,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const audience: Audience | undefined = /\b(women|womens|woman|female|ladies)\b/.test(
          audienceText,
        )
          ? 'women'
          : /\b(kids|kid|youth|junior|boys|girls|toddler|infant)\b/.test(audienceText)
            ? 'youth'
            : /\b(men|mens|man|male)\b/.test(audienceText)
              ? 'men'
              : undefined;
        // Is this actually a PRODUCT page, or did the shopper press the button on a
        // homepage / category grid without opening an item? Mirror the launcher's
        // portable signals so the answer is consistent with where the deer shows:
        // a Product JSON-LD node, an og:type=product tag, a product-price meta, a
        // schema.org/Product scope, or (fallback) a price AND an add-to-cart control
        // — the last requiring both so a category grid of prices never qualifies.
        const ogType = String(readMeta('og:type') || '').toLowerCase();
        const hasProductMeta =
          Boolean(product?.name) ||
          ogType === 'product' ||
          ogType === 'product.item' ||
          ogType === 'og:product' ||
          Boolean(
            document.querySelector(
              'meta[property="product:price:amount"], meta[property="og:price:amount"], meta[itemprop="price"]',
            ),
          ) ||
          Boolean(document.querySelector('[itemtype*="schema.org/Product" i]'));
        // Fallback price signal must be BROAD (any on-page price), like the
        // launcher — not the strict PDP-price extraction above, which is null on
        // storefronts (e.g. Gymshark) that render the price outside the selectors
        // we scrape. Using the strict price here would wrongly block real PDPs.
        const bodyText = (document.body?.innerText || '').slice(0, 20000);
        const hasPrice = /(?:[$£€]\s?\d|\d[\d,]*\.\d{2}\s?(?:USD|EUR|GBP))/.test(bodyText);
        const hasAddToCart = [
          ...document.querySelectorAll<HTMLElement>(
            'button, [role="button"], input[type="submit"], a',
          ),
        ]
          .slice(0, 400)
          .some((el) =>
            /\badd to (?:cart|bag|basket|tote)\b|\bbuy now\b/i.test(
              el.innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '',
            ),
          );
        const isProduct = hasProductMeta || (hasPrice && hasAddToCart);
        return {
          title: title.slice(0, 200),
          isProduct,
          brand:
            (typeof product?.brand === 'object' ? product.brand?.name : product?.brand) ||
            readMeta('og:brand', 'product:brand') ||
            undefined,
          mpn: product?.mpn || product?.sku || article || undefined,
          description: product?.description || readMeta('description') || undefined,
          audience,
          priceCents:
            numericPrice != null && Number.isFinite(numericPrice)
              ? Math.round(numericPrice * 100)
              : null,
          availability,
          currency:
            offer?.priceCurrency ||
            readMeta('product:price:currency', 'og:price:currency') ||
            'USD',
          imageUrl:
            (Array.isArray(product?.image) ? product.image[0] : product?.image) ||
            readMeta('og:image') ||
            undefined,
          breadcrumbs,
          url: location.href.split('?')[0],
          domain: location.hostname.replace(/^www\./, ''),
        };
      },
    });
  return result ?? null;
}

// A friendly, actionable error thrown when the shopper presses Ghoral somewhere
// there is no single product to compare (a homepage, a category grid, search
// results). The message is surfaced by both entry points below.
export class NotAProductPageError extends Error {}

/**
 * Thrown when the tab carries no Ghoral content script — i.e. the host is not on
 * the apparel allowlist, which since 3.5.0 is also the extent of the
 * extension's host permissions.
 */
export class UnsupportedStoreError extends Error {}

export async function startManualComparison(tabId: number): Promise<void> {
  const clickedProduct = await readClickedProductTitle(tabId);
  // Guard: pressed on a page with no product (homepage / category / search) —
  // most often "clicked the button without opening an item". Stop before running
  // the reader and tell the shopper to open a product and try again, instead of
  // comparing a page heading or a category name.
  if (!clickedProduct?.isProduct) {
    throw new NotAProductPageError(
      'Open a product page first — click into an item, then press Ghoral to compare.',
    );
  }
  // The panel ships in the same declared content script as the launcher, so
  // there is nothing to inject here — just tell it to start. The message is
  // versioned, and GHORAL_COMPARE re-checks the build, so a content script left
  // over from a previous unpacked reload still cannot feed a newer worker.
  //
  // A tab with no content script means this host is not on the apparel
  // allowlist. Since 3.5.0 that is also the set of hosts the extension holds
  // permission for, so it genuinely cannot compare here — say that, rather than
  // surfacing Chrome's "Could not establish connection" or hanging.
  let response: { ok?: boolean } | undefined;
  try {
    response = await chrome.tabs.sendMessage(tabId, {
      type: 'GHORAL_MANUAL_COMPARE_V3',
      product: clickedProduct,
    });
  } catch {
    throw new UnsupportedStoreError(
      'Ghoral does not support this store yet. It runs on a curated list of apparel and footwear retailers.',
    );
  }
  if (!response?.ok) throw new Error('Ghoral could not start its current page reader.');
}
