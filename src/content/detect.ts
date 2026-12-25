// Reading the product identity off the page the shopper is on.
//
// Logic only: nothing here renders. The panel is React (see views/), and the
// comparison lifecycle lives in panelController.ts. Everything below answers
// one question — what product is this page about, and what does it cost right
// now — using the structured signals a storefront publishes for Google and
// Facebook, plus a small number of named-retailer readers for the big sites
// that publish none.

import type { PageScalar } from '../core/normalize';
import type { DetectedProduct } from '../core/types';

/**
 * A JSON-LD node, before any of it has been validated. `any` is deliberate:
 * schema.org graphs are arbitrarily shaped, and every read below is already
 * guarded, so `unknown` would only add a cast at each of ~40 property accesses
 * without making any of them safer.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LdNode = Record<string, any>;

/** What a page reader returns before availability and variant enrichment. */
type PartialProduct = Omit<DetectedProduct, 'title'> & { title: string };

// ── Product extraction ─────────────────────────────────────────────────────

function ldProducts(): LdNode[] {
  const out: LdNode[] = [];
  for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
    let parsed;
    try {
      parsed = JSON.parse(el.textContent);
    } catch {
      continue;
    }
    walk(parsed, out);
  }
  return out;
}

function walk(node: unknown, out: LdNode[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, out));
    return;
  }
  const record = node as LdNode;
  const type = record['@type'];
  if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) out.push(record);
  if (record['@graph']) walk(record['@graph'], out);
  if (record.mainEntity) walk(record.mainEntity, out);
}

function meta(prop: string): string | null {
  const el = document.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
  return el?.getAttribute('content') || null;
}

function firstText(selectors: string[]): string | null {
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector);
    const text = el?.getAttribute?.('content') || el?.getAttribute?.('value') || el?.textContent;
    if (text?.trim()) return text.trim();
  }
  return null;
}

function visibleVariantText(): string {
  const selectors = [
    '[class*="color" i]',
    '[class*="colour" i]',
    '[data-qa*="color" i]',
    '[data-testid*="color" i]',
    '[aria-label*="color" i]',
    '[class*="sku" i]',
  ];
  const parts: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(selectors.join(','))) {
    if (!el.getClientRects().length) continue;
    const text = (el.getAttribute('aria-label') || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text && text.length < 120) parts.push(text);
  }
  return [...new Set(parts)].slice(0, 6).join(' ');
}

function priceToCents(v: PageScalar): number | null {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

// Amazon exposes the manufacturer's model in its own product-details list,
// not in JSON-LD. Unlike ASIN or a seller SKU, this is cross-store identity
// evidence (for the Argentina jacket: CM534 on both Amazon and adidas).
function amazonModelNumber(): string | undefined {
  const entries = document.querySelectorAll<HTMLElement>(
    '#productDetails_detailBullets_sections1 tr, #productDetails_techSpec_section_1 tr, #detailBullets_feature_div li, #detailBulletsWrapper_feature_div li',
  );
  for (const entry of entries) {
    const label = entry.querySelector('th, .a-text-bold')?.textContent || '';
    if (!/item\s+model\s+(?:number|no\.?|#)|manufacturer\s+(?:part|model)/i.test(label)) continue;
    const value = [...entry.querySelectorAll<HTMLElement>('td, span')]
      .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
      .find((text) => text && !/item\s+model|manufacturer/i.test(text));
    if (value && /^[a-z0-9][a-z0-9._/-]{2,30}$/i.test(value)) return value;
  }
  return undefined;
}

// Nike calls its manufacturer identifier "style-color" (for example
// FQ8692-500). It is often present only in hydrated page data rather than
// JSON-LD, but it is the strongest cross-seller signal for shoes and cleats.
function nikeStyleColor(): string | undefined {
  const params = new URLSearchParams(location.search);
  for (const key of ['style', 'styleColor', 'style-color', 'sku', 'productId']) {
    const value = params.get(key);
    if (value && /^[A-Z]{2,3}\d{4}-\d{3}$/i.test(value)) return value.toUpperCase();
  }
  const attrs = [
    '[data-style-color]',
    '[data-stylecode]',
    '[data-style-code]',
    '[data-testid*="style" i]',
    '[data-test*="style" i]',
  ];
  for (const el of document.querySelectorAll<HTMLElement>(attrs.join(','))) {
    const text = [
      el.getAttribute('data-style-color'),
      el.getAttribute('data-stylecode'),
      el.getAttribute('data-style-code'),
      el.getAttribute('aria-label'),
      el.textContent,
    ]
      .filter(Boolean)
      .join(' ');
    const found = text.match(/\b[A-Z]{2,3}\d{4}-\d{3}\b/i)?.[0];
    if (found) return found.toUpperCase();
  }
  // Nike's page-state scripts are the final fallback. Scan only script text,
  // never the full document body, to avoid matching recommendation cards.
  for (const script of document.querySelectorAll('script')) {
    const found = script.textContent?.match(
      /(?:style(?:Color|[_-]?code)?["']?\s*[:=]\s*["']?)([A-Z]{2,3}\d{4}-\d{3})\b/i,
    )?.[1];
    if (found) return found.toUpperCase();
  }
  return undefined;
}

// Last-resort price reader for SPA stores that ship no structured data and use
// bespoke class names (Zara's `money-amount__main`, Mango, Massimo Dutti…).
// Scans rendered elements whose class/data hints at a price, skips struck-through
// "original"/"was" prices and installment/shipping figures, and prefers an
// explicit current/sale/main price. Only reached after every structured path and
// the standard selectors fail, and only on a PDP-shaped URL, so it can't light
// up a category grid.
function prominentPrice(): number | null {
  const CURR = /[$£€]\s?(\d[\d,]*(?:\.\d{1,2})?)/;
  const DEC = /\b(\d[\d,]*\.\d{2})\b/;
  const nodes = document.querySelectorAll<HTMLElement>(
    '[class*="price" i],[class*="money" i],[data-qa*="price" i],[data-testid*="price" i],[data-qa-qualifier*="price" i]',
  );
  let fallback: number | null = null;
  for (const el of nodes) {
    const cls = String(
      (el.className as unknown as { baseVal?: string })?.baseVal ?? el.className ?? '',
    ).toLowerCase();
    if (
      /original|\bwas\b|strike|\bold\b|compare|crossed|regular|\blist\b|shipping|save|discount|installment|month|afterpay|klarna|per\b/.test(
        cls,
      )
    )
      continue;
    if (!el.getClientRects().length) continue; // not rendered/visible
    const txt = (el.textContent || '').replace(/\s+/g, ' ');
    const m = txt.match(CURR) || txt.match(DEC);
    if (!m) continue;
    const cents = priceToCents(m[1].replace(/,/g, ''));
    if (cents == null || cents < 100) continue;
    if (/current|sale|now|main|final|special|amount/.test(cls)) return cents;
    if (fallback == null) fallback = cents;
  }
  return fallback;
}

// Zara renders the current amount in its product-detail pane after the
// generic Product schema has already been emitted. The schema commonly has
// the title but omits the selected colour's price, which used to prevent the
// generic price fallback from running at all. Keep this reader narrow to
// Zara's PDP and prefer the live amount over recommendation-card prices.
function zaraCurrentPrice(): number | null {
  if (!/(^|\.)zara\.com$/i.test(location.hostname)) return null;
  const selectors = [
    '[data-qa-qualifier="product-detail-info"] [class*="price" i]',
    '[class*="product-detail-info"] [class*="price" i]',
    '.product-detail-info__price-amount',
    '.price-current__amount',
    '.money-amount__main',
  ];
  for (const selector of selectors) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (!el.getClientRects().length) continue;
      const cents = priceToCents(el.getAttribute('content') || el.textContent);
      if (cents != null && cents >= 100) return cents;
    }
  }
  return null;
}

/** Narrows an arbitrary JSON-LD value to something indexable. */
function isLdNode(value: unknown): value is LdNode {
  return typeof value === 'object' && value !== null;
}

function firstOffer(offers: unknown): LdNode | null {
  if (Array.isArray(offers)) return isLdNode(offers[0]) ? offers[0] : null;
  if (!isLdNode(offers)) return null;
  const record = offers;
  if (record['@type'] === 'AggregateOffer')
    return {
      price: record.lowPrice ?? record.price,
      priceCurrency: record.priceCurrency,
      availability: record.availability,
    };
  return record;
}

// Schema.org availability is a short string or a full schema URL.
// Compare compacted so "Out Of Stock" and "https://schema.org/OutOfStock"
// both resolve. Returns true/false, or null when the page doesn't say.
function availabilityOf(offer: LdNode | null | undefined): boolean | null {
  const raw = offer?.availability || offer?.itemAvailability;
  if (raw == null) return null;
  const text = String(raw).toLowerCase().replace(/\s+/g, '');
  if (
    /\b(outofstock|soldout|discontinued|reserved|backorder|preorder|unavailable|notinstock)\b/.test(
      text,
    )
  )
    return false;
  if (/\b(instock|in_stock|available|inwarehouse|instore)\b/.test(text)) return true;
  return null;
}

// ── sold-out from the buy button (skrape.it technique) ───────────────────
//
// Most retailers don't put a stock "availability" in JSON-LD. What they DO
// render is the add-to-cart control itself, and its attributes are the actual
// answer: a `disabled` submit button, an `aria-disabled` CTA, or a
// `data-sold-out`/`data-available` marker on the variant form. Port of the
// DocElement.attributes / hasAttribute / relaxed-presence idea: read the
// button's own attributes instead of trusting markup metadata or log-posit.
const BUY_BUTTON_RE =
  /(add(?:ed)?\s?(?:to\s)?(?:cart|bag|basket)|sold\s?out|out\s?of\s?stock|pre-?order|notify\s?me|join\s?waitlist|email\s?me|get\s?notified|select\s+(?:size|options)|add\s+to\s+cart)/i;

function buyButtonCandidates(): HTMLElement[] {
  const root: ParentNode =
    document.querySelector<HTMLElement>(
      'form[action*="cart"], form[action*="checkout"], form, main, [data-product], [data-section-type]',
    ) || document;
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button, [role="button"], input[type="submit"], [type="submit"]',
    ),
  ].filter(
    (el) => el.getAttribute('id') || el.getAttribute('aria-label') || (el.textContent || '').trim(),
  );
}

function buttonStockSignal(button: HTMLElement): boolean | null {
  const label = (button.textContent || button.getAttribute('aria-label') || '').trim();
  // Retailers commonly disable the CTA until a size/color is selected. That
  // is not evidence that the product is sold out.
  if (/^select\s+(?:size|options?)$/i.test(label)) return null;
  const ariaDisabled = button.getAttribute('aria-disabled');
  if (
    ariaDisabled === 'true' ||
    ariaDisabled === 'disabled' ||
    (button as HTMLButtonElement).disabled
  )
    return false; // hard disabled → soldout
  // The attribute *name* is the signal: a `data-sold-out` / `data-oos` /
  // `data-unavailable` attribute means "not buyable" regardless of whether a
  // site sets it to "true", "1", "" or anything else. Similarly a
  // `data-available`/`data-in-stock` marker is a positive answer alone.
  if (
    button.classList?.contains('disabled') ||
    button.classList?.contains('sold-out') ||
    button.classList?.contains('oos') ||
    button.classList?.contains('is-sold')
  )
    return false;
  for (const name of [
    'data-sold-out',
    'data-soldout',
    'data-oos',
    'data-out-of-stock',
    'data-unavailable',
    'data-not-available',
  ]) {
    const v = button.getAttribute(name);
    if (v != null) {
      const s = String(v).toLowerCase();
      if (/(true|yes|1|sold|out|backordered|out-of-stock|unavailable)/.test(s)) return false;
      if (/(false|no|0)/.test(s)) return true;
      return false; // attribute present with any other value → sold out
    }
  }
  for (const name of ['data-available', 'data-in-stock', 'data-instock', 'data-instock']) {
    const v = button.getAttribute(name);
    if (v != null) {
      const s = String(v).toLowerCase();
      if (/(false|no|0|sold|out)/.test(s)) return false;
      if (/(true|yes|1|available|in stock)/.test(s)) return true;
      return true; // bare boolean-ish presence → available
    }
  }
  const attrs =
    button.getAttribute('data-stock') ||
    button.getAttribute('data-state') ||
    button.getAttribute('data-status');
  if (attrs != null) {
    const v = String(attrs).toLowerCase();
    if (/(sold out|out.?.of.?.stock|false|0|unavailable|oos|back.?ordered)/.test(v)) return false;
    if (/(in.?stock|true|available|1|instock)/.test(v)) return true;
  }
  return null;
}

function pageButtonAvailability(): boolean | null {
  for (const el of buyButtonCandidates()) {
    const isBuy = BUY_BUTTON_RE.test((el.textContent || '').trim());
    if (!isBuy) continue;
    const s = buttonStockSignal(el);
    if (s != null) return s;
  }
  return null;
}

// Sold-out signals a shopper can actually see. Many stores ship JSON-LD with
// a static "InStock" but render "Sold out"/"Notify me" as the real answer, so
// the visible text — not markup metadata — is the authoritative stock signal.
// A page that hides its status (unknown) must not flip the panel.
function pageVisibleAvailability(): boolean | null {
  const text = (document.body?.innerText || '').toLowerCase().replace(/\s+/g, ' ');
  const soldOut =
    /(out\s*of\s*stock|sold\s*out|currently\s+(unavailable|not\s+available)|unavailable\s+item|pre-?order|back\s*order|discontinued|no\s+longer\s+(available|in\s+stock))/.test(
      text,
    );
  if (!soldOut) return null;
  const nearBuy = text.search(/(out\s*of\s*stock|sold\s*out)/i);
  const context =
    nearBuy >= 0 ? text.slice(Math.max(0, nearBuy - 60), nearBuy + 80) : text.slice(0, 2000);
  // "…sold out" can appear in reviews or recommenders; only count it when it
  // is tied to the buy area (a button, notify list, or near the heading).
  if (
    /\b(notify me|notify me when|join waitlist|waitlist|email me|get notified|back in stock)\b/i.test(
      context,
    )
  )
    return false;
  return null;
}

// Utility/listing paths where a product panel never belongs.
const NON_PRODUCT_PATH =
  /\/(cart|checkout|account|login|sign-?in|register|wishlist|orders?|bag|stores?|help|customer-service|search|deals|gift-?cards?)(\/|$|\?)/i;

const norm = (s: string | null | undefined) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// A product-detail page can contain structured Product records for chat
// widgets, recommendations, or sponsored items. A candidate is trustworthy
// only when it agrees with the visible PDP heading (or the page has exactly
// one structured product and no competing heading).
function titleAgreesWithHeading(
  candidate: string | null | undefined,
  heading: string | null | undefined,
): boolean {
  const words = (value: string | null | undefined) =>
    norm(value)
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(' ')
      .filter((word) => word.length > 1 && !['the', 'and', 'for', 'with', 'new'].includes(word));
  const a = words(candidate);
  const b = words(heading);
  if (!a.length || !b.length) return false;
  const bSet = new Set(b);
  const shared = a.filter((word) => bSet.has(word)).length;
  return shared / Math.min(a.length, b.length) >= 0.55;
}

// Pick the ONE product this page is about — or null when it's a listing.
// Strict on purpose: a category/search grid must not light up the panel.
function pickProductLd(): LdNode | null {
  const prods = ldProducts();
  const priced = prods.filter((p) => priceToCents(firstOffer(p.offers)?.price));
  const ogProduct = meta('og:type') === 'product';
  const heading = firstText(['h1']);
  const candidates = priced.length ? priced : prods;

  // Prefer the record that names the actual on-page product. Do not fall
  // through to an arbitrary record: on Amazon that was a chat widget Product
  // called "Chat history", which poisoned every subsequent store search.
  if (heading) {
    const headingNorm = norm(heading);
    const matching =
      candidates.find((p) => norm(p.name) === headingNorm) ||
      candidates.find((p) => titleAgreesWithHeading(p.name, heading));
    if (matching) return matching;
    if (candidates.length > 1) return null;
  }

  if (ogProduct) {
    // A detail page: prefer the Product matching the OG title, else any priced one.
    const ogTitle = norm(meta('og:title'));
    return (
      candidates.find((p) => norm(p.name) === ogTitle) ||
      candidates.find((p) => titleAgreesWithHeading(p.name, ogTitle)) ||
      (candidates.length === 1 ? candidates[0] : null)
    );
  }
  // No detail-page signal from OG: a single Product is enough for an explicit
  // user-triggered comparison. Price is helpful context, not a requirement.
  return priced.length === 1 ? priced[0] : prods.length === 1 ? prods[0] : null;
}

// Structured-data path (works on most sites; strict to avoid listing pages).
function fromStructuredData(): PartialProduct | null {
  const ld = pickProductLd();
  const ogProduct = meta('og:type') === 'product';
  if (!ld && !ogProduct) return null;

  let title = ld?.name || meta('og:title') || document.querySelector('h1')?.textContent?.trim();
  if (!title) return null;
  title = title.replace(/\s+/g, ' ').trim().slice(0, 200);

  const offer = firstOffer(ld?.offers);
  let priceCents =
    priceToCents(offer?.price) ||
    priceToCents(meta('product:price:amount')) ||
    priceToCents(meta('og:price:amount'));
  if (!priceCents) {
    const priceEl = document.querySelector(
      '[itemprop="price"], [property="product:price:amount"], [data-testid="product-price"]',
    );
    priceCents = priceToCents(priceEl?.getAttribute?.('content') || priceEl?.textContent);
  }

  const brand =
    (typeof ld?.brand === 'object' ? ld.brand?.name : ld?.brand) ||
    meta('og:brand') ||
    meta('product:brand');
  const image = (Array.isArray(ld?.image) ? ld.image[0] : ld?.image) || meta('og:image');
  return {
    title,
    brand: brand || undefined,
    gtin: ld?.gtin13 || ld?.gtin12 || ld?.gtin || ld?.gtin14 || undefined,
    // A retailer SKU identifies a listing in that one store; it is not a
    // manufacturer part number and must not reject the same product elsewhere.
    mpn: ld?.mpn || undefined,
    description: ld?.description || meta('description') || undefined,
    priceCents: priceCents ?? null,
    currency: offer?.priceCurrency || meta('product:price:currency') || 'USD',
    imageUrl: typeof image === 'string' ? image : image?.url,
    availability: availabilityOf(offer),
  };
}

// Per-site DOM readers for major retailers that ship NO product structured
// data (Amazon is the big one). Each only reads a genuine product detail page
// — keyed off the site's own product-URL shape — so listing pages stay quiet.
const SITE_EXTRACTORS: Record<string, () => PartialProduct | null> = {
  'nike.com': () => {
    // Nike's current PDP often omits brand and SKU from Product JSON-LD.
    // Its own page is nevertheless authoritative: every nike.com PDP is a
    // Nike product, and the style-color code is a manufacturer identifier.
    const title = firstText([
      '[data-testid="product-title"]',
      '[data-test="product-title"]',
      '[itemprop="name"]',
      'h1',
    ]);
    if (!title) return null;
    const record = ldProducts().find((item) => titleAgreesWithHeading(item.name, title));
    const offer = firstOffer(record?.offers);
    const priceCents =
      priceToCents(offer?.price) ||
      priceToCents(meta('product:price:amount')) ||
      priceToCents(meta('og:price:amount')) ||
      priceToCents(
        firstText([
          '[data-testid="currentPrice-container"]',
          '[data-testid="product-price"]',
          '[data-test="product-price"]',
        ]),
      ) ||
      prominentPrice();
    const image = Array.isArray(record?.image) ? record.image[0] : record?.image;
    return {
      title: title.replace(/\s+/g, ' ').trim().slice(0, 200),
      brand: 'Nike',
      mpn: record?.mpn || nikeStyleColor(),
      description: record?.description || meta('description') || undefined,
      priceCents: priceCents ?? null,
      currency:
        offer?.priceCurrency ||
        meta('product:price:currency') ||
        meta('og:price:currency') ||
        'USD',
      imageUrl: typeof image === 'string' ? image : image?.url || meta('og:image'),
      availability: availabilityOf(offer),
    };
  },
  'adidas.com': () => {
    // adidas publishes a first-party Product record with the exact article
    // number and price. Prefer it over any recommendation-card markup so
    // shoes, cleats, hats, and apparel all use the same authoritative PDP
    // data rather than relying on a generic page heuristic.
    if (!/\/[A-Z0-9]{5,}\.html?$/i.test(location.pathname)) return null;
    const heading = firstText(['h1']);
    if (!heading) return null;
    const record = ldProducts().find((item) => titleAgreesWithHeading(item.name, heading));
    const offer = firstOffer(record?.offers);
    const priceCents =
      priceToCents(offer?.price) ||
      priceToCents(meta('product:price:amount')) ||
      priceToCents(meta('og:price:amount'));
    const brand = typeof record?.brand === 'object' ? record.brand?.name : record?.brand;
    const image = Array.isArray(record?.image) ? record.image[0] : record?.image;
    return {
      title: heading.replace(/\s+/g, ' ').trim().slice(0, 200),
      brand: brand || 'adidas',
      // adidas's article number is a manufacturer style code, not a
      // store-only checkout SKU, and is valuable cross-store evidence.
      mpn: record?.mpn || record?.sku || undefined,
      description: record?.description || meta('description') || undefined,
      priceCents: priceCents ?? null,
      currency: offer?.priceCurrency || meta('product:price:currency') || 'USD',
      imageUrl: typeof image === 'string' ? image : image?.url || meta('og:image'),
      availability: availabilityOf(offer),
    };
  },
  'amazon.com': () => {
    if (!/\/(?:dp|gp\/product|gp\/aw\/d|product)\/[A-Z0-9]{10}/.test(location.pathname))
      return null;
    const title = document.getElementById('productTitle')?.textContent?.trim();
    if (!title) return null;
    const priceTxt = document.querySelector(
      '#corePriceDisplay_desktop_feature_div .a-offscreen, #corePrice_feature_div .a-offscreen, #apex_desktop .a-price .a-offscreen, .a-price .a-offscreen',
    )?.textContent;
    const priceCents = priceToCents(priceTxt);
    const brand = document
      .getElementById('bylineInfo')
      ?.textContent?.replace(/^\s*(visit the|brand:)\s*/i, '')
      .replace(/['’]s?\s*store\s*$/i, '')
      .replace(/\s*store\s*$/i, '')
      .trim();
    const image =
      document.getElementById('landingImage')?.getAttribute('src') || meta('og:image') || undefined;
    const description =
      firstText(['#feature-bullets', '#productDescription']) || meta('description') || undefined;
    return {
      title: title.slice(0, 200),
      brand: brand || undefined,
      gtin: undefined,
      mpn: amazonModelNumber(),
      priceCents: priceCents ?? null,
      currency: 'USD',
      imageUrl: image,
      description,
    };
  },
  'target.com': () => {
    // Target renders its PDP data after the shell. Its stable attributes are
    // data-test (not data-testid), and a Target product URL ends in a TCIN.
    if (!/\/-\/A-\d+(?:\/|$)/.test(location.pathname)) return null;
    const title = firstText(['[data-test="product-title"]', 'h1']);
    const priceCents = priceToCents(
      firstText([
        '[data-test="product-price"]',
        '[data-test="current-price"]',
        '[data-testid="product-price"]',
      ]),
    );
    if (!title) return null;
    return {
      title: title.replace(/\s+/g, ' ').trim().slice(0, 200),
      brand: firstText(['[data-test="product-brand"]', '[data-test="brand"]']) || undefined,
      gtin: undefined,
      description: meta('description') || undefined,
      priceCents: priceCents ?? null,
      currency: 'USD',
      imageUrl:
        document.querySelector<HTMLImageElement>('[data-test="product-image"] img')?.currentSrc ||
        meta('og:image') ||
        undefined,
    };
  },
  'ebay.com': () => {
    if (!/^\/itm\//i.test(location.pathname)) return null;
    const title =
      firstText(['h1.x-item-title__mainTitle', 'h1[data-testid="x-item-title"]', 'h1']) ||
      meta('og:title');
    const priceText = firstText([
      '[data-testid="x-price-primary"]',
      '.x-price-primary .ux-textspans',
      '[itemprop="price"]',
    ]);
    const priceCents = priceToCents(
      priceText || meta('product:price:amount') || meta('og:price:amount'),
    );
    if (!title) return null;
    return {
      title: title.replace(/\s+/g, ' ').trim().slice(0, 200),
      brand: meta('og:brand') || undefined,
      gtin: undefined,
      priceCents: priceCents ?? null,
      currency: meta('product:price:currency') || 'USD',
      imageUrl: meta('og:image') || undefined,
      description: meta('description') || undefined,
    };
  },
};

function siteExtractor(domain: string): (() => PartialProduct | null) | null {
  const key = Object.keys(SITE_EXTRACTORS).find((k) => domain === k || domain.endsWith('.' + k));
  return key ? (SITE_EXTRACTORS[key] ?? null) : null;
}

export function detectProduct(): DetectedProduct | null {
  if (NON_PRODUCT_PATH.test(location.pathname)) return null;
  const domain = location.hostname.replace(/^www\./, '');

  // Structured data first; fall back to a site-specific reader for the big
  // retailers that don't publish any.
  // Named retailers frequently embed unrelated structured Product records
  // (chat, cross-sell, sponsored). Their PDP DOM is the authoritative source
  // for the product the shopper is viewing, so read it before generic JSON-LD.
  const extract = siteExtractor(domain);
  // A known retailer's reader is deliberately authoritative. If its PDP has
  // not hydrated yet, wait for it instead of falling back to a chat/cart or
  // recommendation Product record elsewhere in the page.
  let data: PartialProduct | null;
  if (extract) {
    data = extract();
    if (!data) return null;
  } else {
    data = fromStructuredData();
  }

  // Many retailers expose a normal product-detail page before their JSON-LD
  // arrives — and some heavy SPAs (Zara, Mango…) ship NO structured data at
  // all, rendering everything client-side under bespoke class names. Accept a
  // single visible product heading when the URL itself has a PDP
  // shape, so category grids do not accidentally activate the panel. The URL
  // shapes include `-p1234567.html` (Zara/Mango/Massimo) and the usual
  // /product|/p|/dp segments.
  const pdpShaped =
    /\/(?:products?|p|item|items|dp|gp\/product|sku|pd)\b/i.test(location.pathname) ||
    /-p\d{4,}\.html?$/i.test(location.pathname) ||
    /\/[^/]+-l\d{2,}\.html?$/i.test(location.pathname);
  if (!data && pdpShaped) {
    const title = firstText([
      '[data-test="product-title"]',
      '[data-testid="product-title"]',
      '[data-qa-qualifier="product-detail-info-name"]',
      '[itemprop="name"]',
      'h1',
    ]);
    const priceCents =
      priceToCents(
        firstText([
          '[data-test="product-price"]',
          '[data-test="current-price"]',
          '[data-testid="product-price"]',
          '[itemprop="price"]',
          '[property="product:price:amount"]',
        ]),
      ) || prominentPrice();
    if (title) {
      data = {
        title: title.replace(/\s+/g, ' ').trim().slice(0, 200),
        priceCents: priceCents ?? null,
        currency: meta('product:price:currency') || meta('og:price:currency') || 'USD',
        imageUrl:
          document.querySelector<HTMLImageElement>(
            '[data-test="product-image"] img, [data-testid="product-image"] img',
          )?.currentSrc ||
          meta('og:image') ||
          undefined,
        description: meta('description') || undefined,
      };
    }
  }
  // A comparison is explicitly user-triggered. If a retailer changes its
  // PDP markup, do not discard the item merely because its named reader or
  // structured-data shape changed: the visible product heading is the
  // primary identity the shopper asked us to search for. Price remains
  // optional and the backend still performs the strict cross-store match.
  if (!data) {
    const title =
      firstText([
        '[data-test="product-title"]',
        '[data-testid="product-title"]',
        '[itemprop="name"]',
        'h1',
      ]) ||
      meta('og:title') ||
      meta('twitter:title');
    if (title) {
      const article = location.pathname.match(/\/([a-z0-9]{5,})\.html?$/i)?.[1];
      const priceCents =
        priceToCents(meta('product:price:amount')) || priceToCents(meta('og:price:amount'));
      data = {
        title: title.replace(/\s+/g, ' ').trim().slice(0, 200),
        brand: meta('og:brand') || (domain === 'adidas.com' ? 'adidas' : undefined),
        mpn: article || undefined,
        description: meta('description') || undefined,
        priceCents: priceCents ?? null,
        currency: meta('product:price:currency') || meta('og:price:currency') || 'USD',
        imageUrl: meta('og:image') || undefined,
      };
    }
  }
  if (!data?.title) return null;
  if (/^(subtotal|chat history|shopping cart|your cart|buy now)$/i.test(data.title.trim()))
    return null;

  // Structured product records may legitimately be title-only (Zara does
  // this for a selected colour/size), so a successful identity read must not
  // suppress the live PDP price reader. This is intentionally before the
  // message to the worker, making the page itself the price authority.
  if (data.priceCents == null) {
    data.priceCents =
      zaraCurrentPrice() ||
      priceToCents(meta('product:price:amount')) ||
      priceToCents(meta('og:price:amount')) ||
      prominentPrice() ||
      null;
  }

  // The page's own visible stock signal wins over JSON-LD metadata: stores
  // frequently mark availability "InStock" in static schema while actually
  // rendering "Sold out". Two authoritative, in-page sources, in order:
  //  1. the buy button's own attributes (disabled / aria-disabled / data-*),
  //  2. visible "sold out"/"notify me" text near the buy area.
  // Only a positive sold-out read overrides; unknown leaves whatever
  // structured data said.
  const buttonSignal = pageButtonAvailability();
  const visible = pageVisibleAvailability();
  const availability =
    buttonSignal === false || visible === false
      ? false
      : buttonSignal === true || visible === true
        ? true
        : (data.availability ?? null);

  const breadcrumbs = extractBreadcrumbs();

  // Fashion-only: this is an apparel/shoes/jewelry extension now. A fashion
  // retailer (Nordstrom, REI) still sells the odd non-fashion item (beauty,
  // camp stoves) — don't light up the panel on those. The breadcrumb trail and
  // title are enough for a cheap gate here; the background does the precise
  // classification. If we truly can't tell, we allow it and let the background
  // decide, rather than hide a real fashion product.
  if (
    breadcrumbs &&
    looksNonFashion(breadcrumbs) &&
    !/\b(shoe|sneaker|boot|cleat|apparel|clothing|jacket|shirt|pant|dress|jean|jewel|ring|necklace|watch|bag|hat|sock)\b/i.test(
      data.title,
    )
  )
    return null;

  const variantText = visibleVariantText();
  if (variantText)
    data.description = [data.description, variantText].filter(Boolean).join(' ').slice(0, 1000);
  return { ...data, availability, breadcrumbs, url: location.href.split('?')[0], domain };
}

// The category trail a retailer renders ("Men / Shoes / Soccer"). The single
// strongest signal for what a product actually is.
function extractBreadcrumbs(): string | null {
  // Structured breadcrumbs first.
  for (const el of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(el.textContent);
      const list = findBreadcrumbList(parsed);
      if (list) return list;
    } catch {
      /* ignore */
    }
  }
  // Then the visible breadcrumb nav.
  const nav = document.querySelector(
    'nav[aria-label*="readcrumb" i], [class*="readcrumb" i], ol[itemtype*="BreadcrumbList"]',
  );
  if (nav) {
    const parts = [...nav.querySelectorAll('a, li, span')]
      .map((n) => n.textContent.trim())
      .filter((t) => t && t.length < 40);
    if (parts.length) return [...new Set(parts)].join(' / ').slice(0, 200);
  }
  return null;
}

function findBreadcrumbList(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findBreadcrumbList(n);
      if (r) return r;
    }
    return null;
  }
  const record = node as LdNode;
  const type = record['@type'];
  if (
    (type === 'BreadcrumbList' || (Array.isArray(type) && type.includes('BreadcrumbList'))) &&
    Array.isArray(record.itemListElement)
  ) {
    return (record.itemListElement as LdNode[])
      .map((e) => e.name || e.item?.name || '')
      .filter(Boolean)
      .join(' / ');
  }
  if (record['@graph']) return findBreadcrumbList(record['@graph']);
  return null;
}

// Cheap negative gate — obvious non-fashion departments a fashion retailer
// might also carry. Deliberately conservative: only skips when the trail
// clearly points elsewhere.
function looksNonFashion(text: string): boolean {
  return (
    /\b(beauty|skin ?care|makeup|fragrance|cosmetic|home|furniture|kitchen|bedding|grocery|electronics|toys?|book|vitamin|supplement|pet|garden|tent|sleeping bag|cookware|camp stove)\b/i.test(
      text,
    ) &&
    !/\b(shoe|sneaker|boot|cleat|apparel|clothing|jacket|shirt|pant|dress|jean|jewel|ring|necklace|watch|bag|hat|sock)\b/i.test(
      text,
    )
  );
}
