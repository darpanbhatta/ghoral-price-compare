// The Google Shopping reader's public surface.
//
// `search` owns the policy: how many product cards to read, how to merge their
// seller clusters, and what to cache. reader.ts owns one card; this owns the
// run. See constants.ts for the reader's overall design note.

import { cacheKeyFor } from './constants';
import { cacheCluster, readCachedCluster } from './clusterCache';
import { renderAndRead } from './reader';
import type { ReadTargets } from './reader';
import { tileToOffer } from './tileToOffer';
import type { GoogleClusterResponse, GoogleTile, ReaderDiagnostics, ReaderRun } from './types';

export type { GoogleClusterResponse } from './types';
export { hasDebuggerPermission } from './debuggerSession';

/**
 * How many product cards one read may open.
 *
 * This is a TIME cost, not a request cost. Every card is opened by clicking
 * inside the one loaded results grid, so the reader issues exactly one
 * `google.com/search` per comparison no matter what this says. That is the
 * whole reason the number could go back up after a CAPTCHA forced it down to
 * three: the problem was never how many cards were read, it was that each one
 * re-fetched the identical query.
 *
 * Six covers the first two rows of a typical Shopping grid, which is where
 * Google puts the duplicate listings of the same product.
 */
const MAX_CARDS = 6;

/**
 * Pause between opening one card and the next. These are clicks inside a page
 * now rather than requests, so this is about looking like reading rather than
 * about rate limiting — it can be much shorter than it had to be before.
 */
const CARD_PACING_MS = 600;

/**
 * Budget for the whole multi-card read. It must stay below compare()'s
 * GOOGLE_SHOPPING_TOTAL_MS: a result that arrives after that is discarded
 * outright, so overrunning does not produce a slow answer, it produces none.
 */
const READER_BUDGET_MS = 26_000;

export interface SearchOptions extends ReadTargets {
  timeoutMs?: number;
}

/**
 * Read the Google Shopping cluster for `query` from the user's own browser.
 * Returns { offers, status, error? }. Never throws — a failure just yields an
 * empty set so the caller can fall back to the server/scrape paths.
 */
export async function search(
  query: string,
  options: SearchOptions = {},
): Promise<GoogleClusterResponse> {
  const { timeoutMs = 16000, ...targets } = options;
  const { targetTitle, targetGarment, targetAudience, targetAthlete } = targets;
  const t0 = Date.now();
  const cacheKey = cacheKeyFor(
    query,
    `${targetTitle || ''}|${targetGarment || ''}|${targetAudience || ''}|${targetAthlete || ''}`,
  );
  const cached = await readCachedCluster(cacheKey);
  if (cached) {
    console.log(`[gshop] "${query}" → ${cached.offers.length} cached offers, ${Date.now() - t0}ms`);
    return { ...cached, cached: true };
  }
  // ONE request. The reader loads the results grid once and opens each of the
  // leading product cards by clicking inside that page, so card coverage is a
  // time cost rather than a request cost. It used to be one full
  // `google.com/search` per card, which meant the identical query was fetched
  // three times in fifteen seconds — the pattern that got sessions challenged.
  const primary = await renderAndRead(
    query,
    {
      timeoutMs: Math.min(timeoutMs, READER_BUDGET_MS),
      maxCards: MAX_CARDS,
      cardPacingMs: CARD_PACING_MS,
    },
    targets,
  );
  const runs: ReaderRun[] = [primary];
  const successfulRuns = runs.filter((run) => run.status === 'cluster');
  const selectedRuns = runs.filter(
    (run) => run.status === 'cluster' || run.status === 'selected_empty',
  );
  const uniqueUrls = [
    ...new Map<string, GoogleTile>(
      successfulRuns
        .flatMap((run) => run.tiles)
        .map((tile) => [`${tile.url}|${tile.priceCents || ''}`, tile]),
    ).values(),
  ];
  // A top-two merge can surface the same merchant twice through different
  // Google cards. Keep the lowest price for each ordinary seller, while a
  // marketplace's individually named merchants remain distinct.
  const bySeller = new Map<string, GoogleTile>();
  for (const tile of uniqueUrls) {
    const sellerKey = `${tile.domain || ''}|${String(tile.seller || tile.domain || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')}`;
    const existing = bySeller.get(sellerKey);
    if (
      !existing ||
      (tile.priceCents != null &&
        (existing.priceCents == null || tile.priceCents < existing.priceCents))
    ) {
      bySeller.set(sellerKey, tile);
    }
  }
  const tiles = [...bySeller.values()];
  const status = tiles.length ? 'cluster' : selectedRuns.length ? 'selected_empty' : primary.status;
  const reason = primary.reason;
  // The reader already reports how many cards it walked and how each one went;
  // there is no second pass to summarise any more.
  const diagnostics: ReaderDiagnostics = { ...(primary.diagnostics ?? {}) };
  // Product-grid tiles are only navigation candidates. They can be adjacent
  // generations/tiers and must never reach the comparison UI. Offers exist
  // only when the exact product's seller cluster was successfully opened.
  const offers =
    status === 'cluster'
      ? tiles.map(tileToOffer).filter((offer): offer is NonNullable<typeof offer> => offer !== null)
      : [];
  const moreStores = diagnostics.moreStores as { found?: boolean; clicked?: boolean } | undefined;
  const sample = diagnostics.sample as string | undefined;
  const diagnosticSummary =
    ` title="${diagnostics.title || ''}" consent=${diagnostics.consent}` +
    ` selectors=${JSON.stringify(diagnostics.selectorCounts)}` +
    ` selection=${JSON.stringify(diagnostics.selection ?? null)}` +
    ` detail=${diagnostics.detailUrl ? 'opened' : 'none'}` +
    ` moreStores=${
      moreStores
        ? `${moreStores.found ? 'found' : 'missing'}:${moreStores.clicked ? 'clicked' : 'not-clicked'}`
        : 'not-seen'
    }` +
    ` panelLinks=${(diagnostics.sidePanelDirectLinks as number | undefined) ?? 0}` +
    `${sample?.length ? ` sample=${JSON.stringify(sample)}` : ''}`;
  const netSummary = diagnostics.netCapture
    ? ` netCapture=${JSON.stringify(diagnostics.netCapture)}`
    : '';
  console.log(
    `[gshop] "${query}" → ${tiles.length} tiles, ${offers.length} offers, ${status}${reason ? ` (${reason})` : ''}${diagnosticSummary}${netSummary}, ${Date.now() - t0}ms`,
  );
  const response: GoogleClusterResponse = {
    offers,
    status: offers.length ? 'ok' : status,
    // A selected-but-empty viewer is still proof that Google accepted the
    // exact product identity. It lets the caller retain the source baseline
    // and honestly say that no other seller was readable.
    cluster: status === 'cluster' || status === 'selected_empty',
    region: primary.region ?? null,
    error: reason ?? null,
    diagnostics,
  };
  await cacheCluster(cacheKey, response);
  return response;
}
