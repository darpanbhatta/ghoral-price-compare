// The comparison pipeline.
//
// One product page in, one ranked comparison out. The engine is Google
// Shopping's own seller cluster (src/sources/google): Google already clusters
// "the same product across sellers" from GTIN/feed data far more reliably than
// any title matcher can, and reading it from the shopper's own session is what
// makes those merchant rows visible at all.
//
// A direct retailer sweep (per-store adapters + fan-out) used to sit behind a
// dormant `ENABLE_RETAILER_SWEEP = false` flag here. It was removed in 3.5.0 —
// it was the lower-quality, higher-maintenance path and the historical source
// of wrong-product matches. See docs/ARCHITECTURE.md, and the
// `experimental/retailer-sweep` branch if it ever needs to come back.

import * as googleShopping from '../sources/google';
import { hasDebuggerPermission } from '../sources/google';
import { retailerForDomain } from '../sources/registry';
import { withDeadline } from '../lib/deadline';
import { isAccessoryFor, normalizeText } from '../core/normalize';
import {
  classifyFashion,
  extractAudience,
  extractCleatTier,
  extractGarment,
  extractSignatureAthlete,
  extractStyleCode,
  extractSurface,
} from '../core/fashion';
import { resolveAudience } from '../core/audience';
import { shouldUseGoogleShopping } from '../core/routing';
import { extractUrlProductCode, manufacturerBrandForDomain } from './brands';
import { GOOGLE_SHOPPING_TIMEOUT_MS, GOOGLE_SHOPPING_TOTAL_MS } from './constants';
import {
  buildGoogleClusterGroup,
  buildSourceOnlyGroup,
  buildTargetGroup,
  enrichFashion,
  makeSourceOffer,
} from './groups';
import { cacheIfPriced, productCacheKey, readProductCache } from './productCache';
import { CLOTHING_COLORS, buildSearchQuery, inferCategory } from './query';
import { readClickedProductTitle } from './pageReader';
import { getPrefs } from '../lib/storage';
import { startWorkerKeepAlive } from './readerTabs';
import type { ComparisonResult, DetectedProduct, SourceReport } from '../core/types';

/**
 * In-flight comparisons, keyed by product identity. Spamming Compare on the
 * same product shares the one running promise instead of launching a second
 * search; a different product still waits, because the Google reader's debugger
 * session is single-flight (see compareOnce).
 */
const inFlightComparisons = new Map<string, Promise<ComparisonResult>>();

export async function compareOnce(
  product: DetectedProduct,
  { tabId }: { tabId?: number } = {},
): Promise<ComparisonResult> {
  const key = productCacheKey(product);
  // Spam / rapid re-click on the same product: return the comparison already
  // running rather than starting a second one. Every caller then gets the exact
  // same result, which is also why re-clicking no longer flickers to a different
  // set of sellers.
  const shared = inFlightComparisons.get(key);
  if (shared) {
    console.log('[ghoral] coalescing duplicate in-flight comparison');
    return shared;
  }
  // A *different* product cannot run concurrently: the Google reader drives one
  // debugger session and two overlapping reads would fight over it.
  if (inFlightComparisons.size) {
    throw new Error('A comparison is already in progress. Please wait a moment.');
  }
  const promise = runComparison(product, tabId);
  inFlightComparisons.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightComparisons.delete(key);
  }
}

async function runComparison(
  product: DetectedProduct,
  tabId: number | undefined,
): Promise<ComparisonResult> {
  const stopKeepAlive = startWorkerKeepAlive();
  try {
    // The product page itself is the price authority. Re-read the shopper's
    // live tab before consulting Google Shopping or other sellers: this protects
    // the baseline from an early content-script run on a client-rendered PDP
    // (notably Zara), where the title appears before the price.
    const sourceProduct = await hydrateSourceProduct(product, tabId);
    const result = await compare(sourceProduct);
    // Final safety net: every comparison route (Google, catalog, retailer
    // sweep, and a cached response) must retain the product page as a baseline
    // whenever we were able to read its title. This lives at the response
    // boundary so an empty result cannot escape through a future early return.
    // Preserve an explicit unsupported-region notice, but otherwise prefer a
    // usable current-page baseline over an error-only panel. This means a
    // transient Google-reader failure can never hide the item the shopper is
    // currently viewing.
    if (!result.groups.length && sourceProduct.title && result.engine !== 'region-unsupported') {
      const source = makeSourceOffer(
        sourceProduct,
        retailerForDomain(sourceProduct.domain),
        undefined,
      );
      if (source) {
        result.groups = [buildSourceOnlyGroup(source)];
        result.sources = result.sources || [];
        delete result.error;
        console.warn(
          `[ghoral] restored source-only result for "${String(sourceProduct.title).slice(0, 60)}"`,
        );
      }
    }
    return result;
  } finally {
    stopKeepAlive();
  }
}

async function hydrateSourceProduct(
  product: DetectedProduct,
  tabId: number | undefined,
): Promise<DetectedProduct> {
  if (!product.url || product.fromWebsite) return product;
  // Re-read the shopper's CURRENT tab — its DOM has hydrated since the click —
  // instead of opening a fresh background tab and reloading the same page. The
  // old approach was a ~5s serial prefix on every compare, flashed a tab, and
  // could hit a cookie/geo wall the live tab had already cleared.
  if (tabId == null || !Number.isInteger(tabId)) return product;
  let page = await readClickedProductTitle(tabId).catch(() => null);
  // A client-rendered PDP (e.g. Zara) can still be filling in its price; one
  // short retry on the same live tab, with no navigation.
  if (page && page.priceCents == null && product.priceCents == null) {
    // One repaint is not enough for several storefronts: title and imagery
    // arrive first, then variant/price data follows in a later client request.
    // Stay on the shopper's live tab and make two bounded reads rather than
    // opening a fresh tab or giving the source row an unknown price.
    for (const delay of [450, 1100]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      page = await readClickedProductTitle(tabId).catch(() => page);
      if (page?.priceCents != null) break;
    }
  }
  if (!page) return product;
  const priceChanged = page.priceCents != null && page.priceCents !== product.priceCents;
  if (priceChanged) console.log(`[ghoral] source page price refreshed: ${page.priceCents}`);
  return {
    ...product,
    // The title already came from the product page detector; do not replace it
    // with a generic/variant heading from a retailer's own page reader.
    brand: product.brand || page.brand,
    imageUrl: product.imageUrl || page.imageUrl,
    audience: product.audience || page.audience,
    priceCents: page.priceCents ?? product.priceCents,
  };
}

async function compare(product: DetectedProduct): Promise<ComparisonResult> {
  // Price comparison deliberately does not use the shopper's location or ZIP.
  const zip: string | undefined = undefined;

  const sourceRetailer = retailerForDomain(product.domain);
  const sourceBrand = product.brand || manufacturerBrandForDomain(product.domain);
  const inferredCategory = inferCategory(product.title);
  const fashion = classifyFashion({
    title: product.title,
    description: product.description,
    breadcrumbs: product.breadcrumbs,
    url: product.url,
    brand: sourceBrand,
  });
  // Marketplaces such as Target sell every category. Their registry category is
  // "general", so use the product title to fan out into the relevant vertical
  // (beauty, tech, etc.) instead of comparing a moisturizer only to Amazon.
  // A garment is always apparel no matter where it is sold (a jacket at REI is
  // still clothing), so a strong clothing signal wins over the store's category.
  const category =
    inferredCategory === 'clothing'
      ? 'clothing'
      : sourceRetailer?.category === 'general' && inferredCategory !== 'general'
        ? inferredCategory
        : sourceRetailer?.category || inferredCategory;
  // A full product title is a terrible store-search query: "Nike Women's
  // Dri-FIT Victory Tennis Dress, Black" returns nothing at H&M or Amazon,
  // where "nike women dress black" finds the item. Build the query from the
  // words that pin the product instead of dumping the whole title in.
  const queryProduct = {
    ...product,
    brand: sourceBrand || (sourceRetailer?.ownLabel ? sourceRetailer.name : undefined),
    garment: extractGarment(
      [product.title, product.description, product.url].filter(Boolean).join(' '),
    ),
  };
  const query = buildSearchQuery(queryProduct, category, fashion);

  // Fashion category (cleats / shoes / apparel / jewelry / accessories) decides
  // which retailer lane we fan out to — a cleat is compared against soccer and
  // athletic stores, a ring only against jewelers. Detection passes breadcrumbs
  // when it has them (the strongest signal); title + URL back it up.
  // Keep an unknown fashion classification distinct from apparel. The old
  // default turned every beauty/tech/home page into "apparel", which made the
  // Google-only fashion route swallow the real backend and retailer fallbacks.
  const fashionCategory = fashion.category || (category === 'clothing' ? 'apparel' : null);

  const t0 = Date.now();
  const cacheKey = productCacheKey(product);
  if (!product.forceFresh) {
    const cached = await readProductCache(cacheKey);
    if (cached) {
      console.log(`[ghoral] product cache hit for "${String(product.title || '').slice(0, 60)}"`);
      return { ...cached, cached: true, tookMs: Date.now() - t0 };
    }
  }

  // Google Shopping's selected-product seller panel is the primary source for
  // fashion: Google itself clusters one product across its merchant offers.
  // The reader opens a temporary background tab because Google does not expose
  // this authenticated product panel to extensions through an API.
  const isFashion = shouldUseGoogleShopping({
    title: product.title,
    category,
    fashionCategory: fashion.category,
  });

  // The reader is OFF until the shopper turns it on in the popup.
  //
  // It drives Chrome's DevTools protocol, which is what makes a background tab
  // actually paint (see sources/google/debuggerSession.ts) — and what makes
  // Chrome show its "started debugging this browser" banner. Chrome will not
  // let `debugger` be an optional permission, so the extension holds it from
  // install; this preference is what decides whether it is ever USED. Nobody
  // sees that banner without having asked for the feature first.
  //
  // The permission check behind it is belt and braces: an enterprise policy can
  // strip a declared permission, and an empty panel would be a mystery.
  if (isFashion && !((await getPrefs()).readerEnabled && (await hasDebuggerPermission()))) {
    console.log('[ghoral] reader is off — cross-seller comparison has not been enabled');
    const gatedSource = makeSourceOffer(product, sourceRetailer, zip);
    const gatedOffer = gatedSource ? enrichFashion(gatedSource, fashionCategory) : null;
    return {
      groups: gatedOffer ? [buildSourceOnlyGroup(gatedOffer)] : [],
      sources: [],
      category,
      tookMs: Date.now() - t0,
      engine: 'reader-disabled',
      requiresPermission: true,
      error:
        'Cross-seller comparison is turned off. Open Ghoral from the toolbar and turn on “Compare across sellers” to let it read Google Shopping’s seller list.',
    };
  }

  let googleMiss = false;
  if (isFashion) {
    try {
      const sourceApparel = fashionCategory === 'apparel' || fashionCategory === 'accessories';
      const sourceStyleCode = extractStyleCode(
        [product.mpn, product.url, product.description].filter(Boolean).join(' '),
      );
      // Clothing has no cross-retailer style code, but the retailer's own product
      // number lives in the URL (H&M ".../productpage.1294765016.html", Zara
      // "…-p12345678.html"). Appending it makes Google surface the EXACT item as
      // the first card — the same trick the cleat style code plays. It is only a
      // discovery/ranking hint fed to the query, never a key used to reject a
      // seller, so a store-specific id is safe to append.
      const sourceUrlCode =
        sourceApparel && !sourceStyleCode ? extractUrlProductCode(product.url) : null;
      const identityCode = sourceStyleCode || sourceUrlCode;
      // Gender is a hard apparel/footwear variant, and where it is written down
      // differs by store: Nike puts it in the title, adidas and most of the rest
      // put it only in the breadcrumb trail. core/audience.ts walks those
      // signals in order of trust and returns null when the page genuinely does
      // not say — which disables the gate rather than guessing, because forcing
      // a gender opens the wrong-department card and drops valid sellers.
      const sourceAudience = resolveAudience({
        declared: product.audience,
        breadcrumbs: product.breadcrumbs,
        url: product.url,
        title: product.title,
        description: product.description,
      });
      // Keep the search itself BROAD — the seller cluster hangs off Google's
      // aggregated product card, and adding the brand (especially an own-label
      // store name) or a gender word narrows the results toward a single-merchant
      // listing, which is what collapsed the store count. Gender is enforced
      // below at the matching/filter stage (targetAudience), where it drops the
      // wrong-department card WITHOUT shrinking discovery.
      const googleQuery =
        [
          String(product.title || query)
            .replace(/\s+/g, ' ')
            .trim(),
          identityCode,
        ]
          .filter(Boolean)
          .join(' ') || query;
      // A cleat's surface (FG/AG/SG/…) is a hard variant, but Nike's PDP title
      // omits it — "firm-ground" survives only in the URL slug. Read it from
      // title + description + URL and hand it to the reader so it never opens the
      // wrong-surface product card (an FG source was opening an "SE AG" card).
      const sourceSurface =
        fashionCategory === 'cleats'
          ? extractSurface(
              [product.title, product.description, product.url].filter(Boolean).join(' '),
            )
          : null;
      // Tier (Pro/Elite/Academy/Club) is a hard variant too — a Pro Mbappé must
      // never open the Elite Mbappé card just because "Kylian Mbappé" overlaps.
      // The URL slug ("…-pro-…") carries it even when the title doesn't.
      const sourceTier =
        fashionCategory === 'cleats'
          ? extractCleatTier(
              [product.title, product.description, product.url].filter(Boolean).join(' '),
            )
          : null;
      // A named-athlete boot is a separate signature edition. Its player name
      // must be present on the Google product card; otherwise Google can pick
      // the standard model simply because it has more generic title overlap.
      const sourceAthlete =
        fashionCategory === 'cleats' || fashionCategory === 'shoes'
          ? extractSignatureAthlete(
              [product.title, product.description, product.url].filter(Boolean).join(' '),
            )
          : null;
      // Apparel collections commonly reuse every title word except the actual
      // garment ("Trefoil Essentials Woven" jacket/pants/shorts). Read that
      // hard identity from the whole PDP, including its URL slug.
      const sourceGarment =
        fashionCategory === 'apparel'
          ? extractGarment(
              [product.title, product.description, product.url].filter(Boolean).join(' '),
            )
          : null;
      // Colorway is a hard variant for clothing too — a beige hoodie is not the
      // black one. Branded apparel encodes it in the style code (handled like a
      // cleat colorway); codeless apparel states it as a word, so read that.
      const sourceColor =
        fashionCategory === 'apparel'
          ? normalizeText(
              [product.title, product.url, product.description].filter(Boolean).join(' '),
            )
              .split(' ')
              .find((word) => CLOTHING_COLORS.includes(word)) || null
          : null;
      const g = await withDeadline<googleShopping.GoogleClusterResponse | null>(
        googleShopping.search(googleQuery, {
          timeoutMs: GOOGLE_SHOPPING_TIMEOUT_MS,
          targetTitle: product.title,
          targetSurface: sourceSurface,
          targetTier: sourceTier,
          targetAthlete: sourceAthlete,
          targetStyleCode: identityCode,
          targetGarment: sourceGarment,
          targetAudience: sourceAudience,
          targetColor: sourceColor,
          sourceDomain: product.domain,
          sourceBrand,
          sourceFootwear: fashionCategory === 'cleats' || fashionCategory === 'shoes',
          sourceApparel,
        }),
        GOOGLE_SHOPPING_TOTAL_MS,
        null,
      );
      // Google served a non-US surface (¥/€/£): the reader and the whole USD
      // pipeline can't price it, and the US retailer sweep would fare no better.
      // Tell the shopper honestly instead of falling through to a slow, doomed
      // scrape that ends in a mysterious empty panel.
      // Google is challenging this session. Say so plainly and stop: the
      // shopper resolves it themselves, in their own browser, by completing the
      // check once. Ghoral neither reads nor works around the challenge, and a
      // silent retry is what escalates it.
      if (g?.status === 'rate_limited') {
        console.warn('[ghoral] Google is asking this session to verify; stopping');
        const baseline = makeSourceOffer(product, sourceRetailer, zip);
        const baselineOffer = baseline ? enrichFashion(baseline, fashionCategory) : null;
        return {
          groups: baselineOffer ? [buildSourceOnlyGroup(baselineOffer)] : [],
          sources: [],
          category,
          tookMs: Date.now() - t0,
          engine: 'google-rate-limited',
          error:
            'Google is asking to verify this browser before it will show seller results. Open google.com in a tab, complete the check once, then press Compare again.',
        };
      }
      if (g?.status === 'region_unsupported') {
        console.log(
          `[ghoral] Google Shopping surface is ${g.region || 'non-US'}; region not supported, stopping early`,
        );
        return {
          groups: [],
          sources: [],
          category,
          tookMs: Date.now() - t0,
          engine: 'region-unsupported',
          error:
            'Ghoral compares US sellers and prices in USD. You appear to be shopping from another region, so cross-seller comparison isn’t available here yet — connect to a US VPN to use it.',
        };
      }
      // The page being viewed is always a valid baseline once we have read its
      // product identity. A Google viewer can correctly open an exact product
      // yet expose no parseable seller rows (including a single-seller panel),
      // so tying the source row to `g.offers.length` turned that honest case
      // into a misleading reader-error screen.
      const rawSource = makeSourceOffer(product, sourceRetailer, zip);
      const sourceOffer = rawSource ? enrichFashion(rawSource, fashionCategory) : null;
      if (sourceOffer) {
        // Google already clustered these as the SAME product — that is the whole
        // reason we read its seller panel. Do NOT re-open each merchant page and
        // re-match against the source: it slowed the happy path by opening a tab
        // per seller and, worse, dropped EVERY valid seller whenever the source
        // is a colorway / edition variant whose style code differs from the
        // cluster's other listings (e.g. a Nike "SE" cleat, IF8508-001, vs the
        // standard Vapor 17 Elite FG the cluster lists). Trust the cluster — its
        // offers already carry direct merchant URLs and the panel's live prices.
        // Cleat SURFACE (FG/SG/AG/TF/IC) is a hard variant: trust Google for the
        // MODEL but still drop any seller whose surface conflicts with the source
        // (sourceSurface, computed above from the URL). Unknown surfaces are kept
        // so we never over-filter.
        // A spoofed / gray-market listing wears the source STORE's own name but
        // links to an unrelated domain — a Hollister hoodie "sold by Hollister
        // Co - Official" whose URL is drmeister.at. A genuine other seller has
        // its own name, so a source-name match on a foreign domain is spam.
        const sourceSellerName = normalizeText(sourceOffer.seller?.name || '');
        const sourceHost = String(product.domain || '')
          .replace(/^www\./, '')
          .toLowerCase();
        const candidates = (g?.offers ?? [])
          .filter((offer) => !isAccessoryFor(offer.title, product.title))
          .map((offer) => enrichFashion(offer, fashionCategory))
          .filter((offer) => {
            // A real listing links to a product PAGE. A cloaked spam / affiliate
            // redirect is a BARE DOMAIN with no path — often just a tracking
            // query ("drmeister.at/?m=168…", "leasybike.nl/?v=482…"). It cannot
            // point at this product, so drop it outright.
            try {
              const merchantUrl = new URL(offer.outboundUrl || offer.url || '');
              if (!merchantUrl.pathname.replace(/\/+$/, '')) {
                console.log(
                  `[ghoral] dropping pathless link ${merchantUrl.hostname}${merchantUrl.search.slice(0, 24)}`,
                );
                return false;
              }
            } catch {
              /* leave an unparseable url to later stages */
            }
            const offerHost = String(offer.seller?.domain || '')
              .replace(/^www\./, '')
              .toLowerCase();
            if (
              offerHost &&
              offerHost !== sourceHost &&
              sourceSellerName &&
              normalizeText(offer.seller?.name || '') === sourceSellerName
            ) {
              console.log(`[ghoral] dropping spoofed "${offer.seller?.name}" on ${offerHost}`);
              return false;
            }
            if (sourceSurface) {
              const offerSurface = offer.attributes?.surface || extractSurface(offer.title);
              if (offerSurface && offerSurface !== sourceSurface) {
                console.log(
                  `[ghoral] dropping ${offer.seller?.domain} — surface ${offerSurface} ≠ source ${sourceSurface}`,
                );
                return false;
              }
            }
            if (sourceTier) {
              const offerTier = offer.attributes?.cleat_tier || extractCleatTier(offer.title);
              if (offerTier && offerTier !== sourceTier) {
                console.log(
                  `[ghoral] dropping ${offer.seller?.domain} — tier ${offerTier} ≠ source ${sourceTier}`,
                );
                return false;
              }
            }
            const offerIdentityText = [offer.title, offer.raw?.description, offer.url]
              .filter(Boolean)
              .join(' ');
            const offerGarment = offer.attributes?.garment || extractGarment(offerIdentityText);
            if (sourceGarment && offerGarment && offerGarment !== sourceGarment) {
              console.log(
                `[ghoral] dropping ${offer.seller?.domain} — garment ${offerGarment} ≠ source ${sourceGarment}`,
              );
              return false;
            }
            const offerAudience = offer.attributes?.audience || extractAudience(offerIdentityText);
            if (sourceAudience && offerAudience && offerAudience !== sourceAudience) {
              // Google has already clustered this listing under the exact
              // product viewer. Marketplace titles often mention youth sizes
              // as an available option, which is not proof that the whole
              // listing is a youth-only product. Keep trusted-cluster sellers
              // in that ambiguous case; non-Google matching remains strict.
              if (!g?.cluster) {
                console.log(
                  `[ghoral] dropping ${offer.seller?.domain} — audience ${offerAudience} ≠ source ${sourceAudience}`,
                );
                return false;
              }
              console.log(
                `[ghoral] retaining trusted Google seller ${offer.seller?.domain} despite audience ${offerAudience} ≠ source ${sourceAudience}`,
              );
            }
            return true;
          });
        // A cluster is Google's own proof of identity, so its group is built
        // directly; anything else must be matched against the viewed page.
        // `buildGoogleClusterGroup` can still return null when no member
        // survives pricing and eligibility.
        const groups = g?.cluster
          ? [buildGoogleClusterGroup(sourceOffer, candidates, product, zip)].filter(
              (group): group is NonNullable<typeof group> => group !== null,
            )
          : buildTargetGroup(sourceOffer, candidates, product, zip);
        const competitors = (groups[0]?.offers || []).filter(
          (offer) => offer.seller?.domain !== product.domain,
        );
        if (competitors.length) {
          const sources: SourceReport[] = [
            ...new Set(groups[0].offers.map((offer) => offer.seller.domain).filter(Boolean)),
          ].map((domain) => ({ source: domain, name: domain, status: 'ok', offers: 1, tookMs: 0 }));
          console.log(
            `[ghoral] "${googleQuery}" → GOOGLE cluster → ${groups[0].offers.length} offers (${competitors.length} sellers), ${Date.now() - t0}ms`,
          );
          const result: ComparisonResult = {
            groups,
            sources,
            category,
            tookMs: Date.now() - t0,
            engine: 'google-shopping',
          };
          cacheIfPriced(cacheKey, result, product);
          return result;
        }
        // Google opened the exact product but shows no other seller — a real
        // (if rare) "only sold here" answer. Keep the page as its own baseline
        // row rather than pretending the reader failed.
        console.log(`[ghoral] Google cluster for "${googleQuery}" had no other seller`);
        // Do not cache an empty seller set. Google can mount the selected
        // product before its merchant rows, so the safe source-only display
        // must still let “Compare again” perform a real retry.
        return {
          groups: [buildSourceOnlyGroup(sourceOffer)],
          sources: [],
          category,
          tookMs: Date.now() - t0,
          engine: 'google-shopping',
        };
      } else if (g?.status && g.status !== 'cluster' && g.status !== 'selected_empty') {
        console.log(
          `[ghoral] Google did not open an exact seller cluster for "${googleQuery}" (status=${g.status || 'none'})`,
        );
      }
      googleMiss = true;
    } catch (err) {
      googleMiss = true;
      console.log(
        `[ghoral] google cluster failed: ${String(err instanceof Error ? err.message : err).slice(0, 80)}; falling through`,
      );
    }
  }
  // Google Shopping's seller cluster is the ONLY comparison engine. Reaching
  // here means Google did not open one (blocked, no exact product, or a
  // transient reader hiccup). In practice that is almost always a temporary
  // reader problem rather than a genuinely uncatalogued product, so we say so
  // honestly and let the shopper retry, instead of leaving an empty panel.
  if (googleMiss) {
    // Google can fail to expose its seller viewer even though the current
    // product page was read successfully. Preserve that page as the
    // comparison baseline instead of throwing away its identity (and often
    // its just-refreshed live price) behind an empty error screen. Do not
    // cache it: "Compare again" must still make a fresh Google attempt.
    const baselineSource = makeSourceOffer(product, sourceRetailer, zip);
    const baselineOffer = baselineSource ? enrichFashion(baselineSource, fashionCategory) : null;
    if (baselineOffer) {
      console.log(
        `[ghoral] Google reader missed; keeping source baseline for "${String(product.title).slice(0, 60)}"`,
      );
      return {
        groups: [buildSourceOnlyGroup(baselineOffer)],
        sources: [],
        category,
        tookMs: Date.now() - t0,
        engine: 'google-reader-unavailable',
        readerWarning: 'Google Shopping seller data was unavailable for this attempt.',
      };
    }
    // A reader failure without a usable page identity — not cached, so
    // "Compare again" actually re-runs it.
    return {
      groups: [],
      sources: [],
      category,
      tookMs: Date.now() - t0,
      engine: 'google-empty',
      error:
        'Couldn’t read Google Shopping’s sellers for this item. This is almost always a brief reader hiccup — press Compare again in a moment.',
    };
  }
  // Not a category we compare across sellers: just show the page itself.
  const baselineSource = makeSourceOffer(product, sourceRetailer, zip);
  const baselineOffer = baselineSource ? enrichFashion(baselineSource, fashionCategory) : null;
  const result: ComparisonResult = {
    groups: baselineOffer ? [buildSourceOnlyGroup(baselineOffer)] : [],
    sources: [],
    category,
    tookMs: Date.now() - t0,
    engine: 'not-fashion',
  };
  cacheIfPriced(cacheKey, result, product);
  return result;
}
