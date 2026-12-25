// The render loop: open Google Shopping in a background tab of the shopper's
// own session, find the exact product card, open its seller cluster, and read
// every merchant row — from the DOM where Google renders one, and from the
// captured network response where it does not.
//
// One `renderAndRead` call is one product card. `search` (index.ts) is what
// decides how many cards to read and merges their clusters.

import {
  advanceGoogleMerchantPanel,
  closeGoogleProductViewer,
  extractGoogleAllStoresOffers,
  extractGoogleMerchantPanelOffers,
  extractGoogleSelectedProductOffers,
  extractGoogleShoppingTiles,
  findGoogleMoreStoresControl,
  googleGridReadyState,
  openBestGoogleShoppingProduct,
  revealGoogleProductSellerPanel,
  selectedGoogleProductPanelState,
} from './pageScripts';
import {
  clickAtPoint,
  dbgAttach,
  dbgDetach,
  dbgSend,
  forceRender,
  pollPage,
  sleep,
} from './debuggerSession';
import { buildNetCapture, extractOffersFromGoogleResponse } from './responseParsing';
import type { NetCaptureState } from './responseParsing';
import { shoppingUrl } from './constants';
import { trackReaderTab } from './clusterCache';
import type { ClickedCardReport, GoogleTile, ReaderDiagnostics, ReaderRun } from './types';

/** Everything the caller can pin about the product being compared. */
export interface ReadTargets {
  targetTitle?: string | null;
  targetSurface?: string | null;
  targetStyleCode?: string | null;
  targetTier?: string | null;
  targetGarment?: string | null;
  targetAudience?: string | null;
  targetColor?: string | null;
  sourceDomain?: string | null;
  sourceBrand?: string | null;
  sourceFootwear?: boolean;
  sourceApparel?: boolean;
  targetAthlete?: string | null;
}

interface PanelState {
  opened?: boolean;
  [key: string]: unknown;
}

interface OfferBatch {
  offers?: GoogleTile[];
  diagnostics?: Record<string, unknown>;
}

export interface ReadOptions {
  /** Budget for the whole read, across every card. */
  timeoutMs: number;
  /**
   * How many product cards to open. They are all read inside ONE loaded page,
   * so this is a time cost, not a request cost — the reader issues exactly one
   * `google.com/search` per call regardless.
   */
  maxCards?: number;
  /** Pause between cards, so the clicks read as browsing rather than a script. */
  cardPacingMs?: number;
}

/**
 * Open the Shopping results in a background tab of the user's own session, read
 * the seller cluster behind each of the leading product cards, and close the
 * tab. Returns the merged merchant rows.
 *
 * ONE PAGE LOAD. The grid is fetched once and every card is opened by clicking
 * within it, because the alternative — reloading the same query per card —
 * wasted time and, more importantly, is the repeated-identical-request pattern
 * that gets a browsing session challenged.
 */
export async function renderAndRead(
  query: string,
  options: ReadOptions,
  targets: ReadTargets = {},
): Promise<ReaderRun> {
  const { timeoutMs, maxCards = 1, cardPacingMs = 900 } = options;
  const {
    targetTitle = null,
    targetSurface = null,
    targetStyleCode = null,
    targetTier = null,
    targetGarment = null,
    targetAudience = null,
    targetColor = null,
    sourceDomain = null,
    sourceBrand = null,
    sourceFootwear = false,
    sourceApparel = false,
    targetAthlete = null,
  } = targets;
  if (!globalThis.chrome?.tabs || !globalThis.chrome?.scripting) {
    return { status: 'unsupported', tiles: [] };
  }
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  await trackReaderTab(tab.id, true);
  const tabId = tab.id!;
  const target: chrome.debugger.Debuggee = { tabId };
  let attached = false;

  // Search-grid traffic contains every sibling model. Enable capture only when
  // the exact product card is about to be opened, never while Google is loading
  // its broad result grid.
  const net: NetCaptureState = {
    phase: 'search',
    candidates: new Map(),
    finished: new Set(),
    drained: new Set(),
    bodies: [],
  };
  const beginDetailCapture = () => {
    net.phase = 'detail';
    net.candidates.clear();
    net.finished.clear();
    net.drained.clear();
    net.bodies.length = 0;
  };
  const onNet = (source: chrome.debugger.Debuggee, method: string, rawParams?: object): void => {
    if (source.tabId !== tabId) return;
    const params = (rawParams ?? {}) as {
      requestId: string;
      response?: { url?: string; mimeType?: string };
    };
    if (method === 'Network.responseReceived') {
      if (net.phase !== 'detail') return;
      const url = params.response?.url || '';
      const mime = params.response?.mimeType || '';
      // Capture broadly — Google's seller endpoint varies (/shopping, /async,
      // batchexecute, …) — but skip static assets. drainNet keeps only bodies
      // that actually contain merchant URLs/prices, so this stays cheap.
      if (
        !/\.(?:js|css|png|jpe?g|gif|webp|woff2?|svg|ico|mp4|map)(?:[?#]|$)/i.test(url) &&
        /(?:json|javascript|text|protobuf|octet-stream|xml)/i.test(mime || 'text') &&
        url.includes('google.com')
      ) {
        net.candidates.set(params.requestId, url);
      }
    } else if (method === 'Network.loadingFinished' && net.candidates.has(params.requestId)) {
      net.finished.add(params.requestId);
    }
  };
  const drainNet = async () => {
    for (const id of net.finished) {
      if (net.drained.has(id)) continue;
      net.drained.add(id);
      try {
        const { body, base64Encoded } = await dbgSend<{
          body: string;
          base64Encoded: boolean;
        }>(target, 'Network.getResponseBody', { requestId: id });
        const text = base64Encoded ? atob(body) : body;
        // Keep only responses that carry seller data (a non-Google URL or a $
        // price), so we don't accumulate telemetry/layout payloads.
        if (
          text &&
          text.length > 60 &&
          (/https?:(?:\\?\/){2}(?!(?:www\.)?(?:google|gstatic)\.com)/i.test(text) ||
            /\$\s?\d/.test(text))
        ) {
          net.bodies.push({ url: net.candidates.get(id) ?? '', len: text.length, text });
        }
      } catch {
        /* body may be gone */
      }
    }
  };

  try {
    // Force the hidden tab to render before it loads Google (see forceRender).
    if (globalThis.chrome?.debugger) {
      try {
        await dbgAttach(target);
        attached = true;
        await forceRender(target);
        chrome.debugger.onEvent.addListener(onNet);
        await dbgSend(target, 'Network.enable', {}).catch(() => undefined);
      } catch {
        attached = false;
      }
    }
    await chrome.tabs.update(tabId, { url: shoppingUrl(query) });
    const deadline = Date.now() + timeoutMs;
    let tiles: GoogleTile[] = [];
    let diagnostics: ReaderDiagnostics | null = null;
    let reapplied = false;
    // Poll until the forced-render grid has painted (or we run out of time).
    while (Date.now() < deadline) {
      // Re-apply the metrics override once after the real page has loaded (a
      // navigation can clear it), then scroll to trip Google's lazy-load.
      if (attached && !reapplied) {
        reapplied = true;
        await forceRender(target).catch(() => undefined);
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          world: 'ISOLATED',
          func: () => {
            window.scrollTo(0, document.body.scrollHeight);
            window.scrollTo(0, 0);
          },
        });
      } catch {
        /* still navigating */
      }
      interface TileRead {
        tiles?: GoogleTile[];
        diagnostics?: ReaderDiagnostics;
      }
      let result: TileRead | undefined;
      try {
        [{ result } = {} as chrome.scripting.InjectionResult<TileRead>] =
          await chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: extractGoogleShoppingTiles,
          });
      } catch {
        await sleep(175);
        continue; // page still navigating / not injectable yet
      }
      if (result && Array.isArray(result.tiles)) {
        tiles = result.tiles;
        diagnostics = result.diagnostics ?? null;
        if (tiles.length) break;
        // A confidently non-US surface will never yield $-priced tiles; stop
        // polling now so the honest region message appears in ~1s, not ~18s.
        if (diagnostics?.currency && diagnostics.currency !== 'USD') break;
      }
      await sleep(175);
    }
    // Stop the moment Google challenges the session. Reading on would mean
    // re-requesting into a challenge, which is what escalates it.
    if (diagnostics?.rateLimited) {
      console.warn('[gshop] Google served a CAPTCHA / unusual-traffic page; stopping this read');
      return { status: 'rate_limited', tiles: [], diagnostics };
    }
    if (!tiles.length) {
      // A non-US Google Shopping surface prices its tiles in ¥/€/£, which the
      // $-based reader (and the whole USD pipeline) cannot use — so it finds
      // zero tiles for a legitimate reason. Report that distinctly instead of a
      // generic "empty" so the caller can tell the shopper this is a regional
      // limit, not a failure they should retry.
      if (diagnostics?.currency && diagnostics.currency !== 'USD') {
        return {
          status: 'region_unsupported',
          region: diagnostics.currency,
          tiles,
          diagnostics,
        };
      }
      return { status: 'empty', tiles, diagnostics: diagnostics ?? undefined };
    }

    // ── One card ─────────────────────────────────────────────────────────
    // Reads the seller cluster for a single product card. Everything it needs
    // — the tab, the debugger target, the network capture — is already in
    // scope, so it costs no page load: the grid is loaded once, above, and a
    // card is opened by CLICKING it.
    // Set when a card could only be opened by navigating to it, which destroys
    // the grid the walk depends on.
    let navigatedAway = false;
    const readCard = async (candidateIndex: number): Promise<ReaderRun> => {
      let clicked: ClickedCardReport | undefined;
      try {
        [{ result: clicked } = {} as chrome.scripting.InjectionResult<ClickedCardReport>] =
          await chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: openBestGoogleShoppingProduct,
            args: [
              targetTitle || query,
              false,
              candidateIndex,
              targetSurface,
              targetStyleCode,
              targetTier,
              targetGarment,
              targetAudience,
              targetColor,
              sourceDomain,
              sourceBrand,
              sourceFootwear,
              sourceApparel,
              targetAthlete,
            ],
          });
      } catch {
        /* the tile reader diagnostics still describe this run */
      }

      let selected = false;
      let selectionState: PanelState | null = null;
      if (clicked?.point) {
        beginDetailCapture();
        // First activate the exact card inside the Google page itself.
        try {
          await chrome.scripting.executeScript({
            target: { tabId },
            world: 'ISOLATED',
            func: openBestGoogleShoppingProduct,
            args: [
              targetTitle || query,
              true,
              candidateIndex,
              targetSurface,
              targetStyleCode,
              targetTier,
              targetGarment,
              targetAudience,
              targetColor,
              sourceDomain,
              sourceBrand,
              sourceFootwear,
              sourceApparel,
              targetAthlete,
            ],
          });
        } catch {
          /* real-pointer fallback below */
        }
        selectionState = await pollPage<PanelState>(tabId, selectedGoogleProductPanelState, {
          timeoutMs: 1100,
        });
        selected = Boolean(selectionState?.opened);
        if (!selected) {
          await clickAtPoint(target, clicked.point);
          selectionState = await pollPage<PanelState>(tabId, selectedGoogleProductPanelState, {
            timeoutMs: 1100,
          });
          selected = Boolean(selectionState?.opened);
        }
      }
      // Last resort: navigate straight to the product URL. This is the one
      // remaining request a card can cost, so it is also the point at which the
      // walk has to stop — it replaces the results grid, and re-fetching the
      // query to get it back is exactly the repeated-search pattern this whole
      // structure exists to avoid. `navigatedAway` tells the caller.
      if (!selected && clicked?.productUrl) {
        navigatedAway = true;
        try {
          beginDetailCapture();
          await chrome.tabs.update(tabId, { url: clicked.productUrl });
          selectionState = await pollPage<PanelState>(tabId, selectedGoogleProductPanelState, {
            timeoutMs: 1500,
          });
          selected = Boolean(selectionState?.opened);
        } catch {
          /* click fallback / diagnostics below still apply */
        }
      }
      diagnostics = { ...(diagnostics || {}), clicked, selection: selectionState };
      // The product viewer, then its "More stores" control, mount asynchronously
      // in background tabs. Give the exact product panel a moment to become a
      // real seller surface before looking for that control.
      if (selected) await sleep(175);

      // The clicked detail panel is client-rendered. Its initial merchant preview
      // is deliberately incomplete, so click "More stores" before reading offers.
      // Google has already selected the same-product cluster at this point; we
      // preserve every seller it presents rather than title-matching them again.
      // Google changes its product-viewer semantics frequently. `selected` is a
      // useful diagnostic but not a safety condition: the right-side seller
      // panel can be visibly open while its old organic-offer marker is absent.
      // The readers below already constrain themselves to that panel, so run
      // them whenever we successfully activated the best product card.
      if (clicked?.clicked) {
        // Press "More stores" as long as Google still offers it (bounded by this
        // cap), so a layout that paginates or re-shows the control keeps loading
        // additional sellers instead of stopping after the first expansion.
        const MAX_MORE_STORES_CLICKS = 6;
        let moreStoresClicks = 0;
        let sellerPanelRevealPasses = 0;
        let stablePasses = 0;
        let detailNetworkRead = false;
        const collected = new Map<string, GoogleTile>();
        const collect = (offers: GoogleTile[] | undefined) => {
          for (const offer of offers ?? []) {
            // Merchant URL is the natural identity here. Keep marketplace rows
            // separate when Google gives different seller destinations.
            const key = `${offer.url}|${offer.priceCents || ''}`;
            if (!collected.has(key)) collected.set(key, offer);
          }
        };
        const collectDetailNetworkOffers = () => {
          // Capture starts only immediately before the exact Google product card
          // is activated. These responses therefore belong to that selected
          // product viewer, rather than the broad search grid. Some current
          // Shopping layouts render only a two-seller DOM preview and offer no
          // "More stores" control, while their detail response already contains
          // every merchant URL and price. Use that response to supplement the
          // thin preview with the selected card's proven product identity.
          const offers = net.bodies
            .flatMap((body) => extractOffersFromGoogleResponse(body.text))
            .filter((offer) => offer.url && offer.domain && offer.priceCents)
            .map((offer) => ({
              ...offer,
              title: clicked.bestTitle || targetTitle || query,
              raw: { ...(offer.raw ?? {}), source: 'google_detail_network' },
            }));
          collect(offers);
          return offers;
        };
        while (Date.now() < deadline) {
          try {
            const [{ result: moreStores } = {}] = await chrome.scripting.executeScript({
              target: { tabId },
              world: 'ISOLATED',
              func: findGoogleMoreStoresControl,
            });
            if (moreStores) {
              diagnostics = {
                ...(diagnostics || {}),
                clicked,
                detailUrl: moreStores.url,
                moreStores: {
                  found: Boolean(moreStores.found),
                  label: moreStores.label || '',
                  clicks: moreStoresClicks,
                },
              };
            }
            if (moreStores?.found && moreStoresClicks < MAX_MORE_STORES_CLICKS) {
              // A DOM click works in several current Google Shopping variants.
              // If it leaves the button in place, use a real CDP pointer click as
              // the fallback rather than assuming dispatch success means opened.
              const [{ result: nativeClick } = {}] = await chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: findGoogleMoreStoresControl,
                args: [true],
              });
              await sleep(175);
              const [{ result: controlAfterNative } = {}] = await chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: findGoogleMoreStoresControl,
              });
              if (controlAfterNative?.found) await clickAtPoint(target, controlAfterNative.point);
              void nativeClick;
              moreStoresClicks += 1;
              diagnostics = {
                ...(diagnostics || {}),
                moreStores: {
                  found: true,
                  label: moreStores.label || '',
                  clicks: moreStoresClicks,
                },
              };
              // Let Google's expanded seller list render, then fall through (no
              // `continue`) to read and scroll this pass, so every press is paired
              // with a fetch instead of another blind click.
              await sleep(350);
            }
            // Seller rows are below the product details on this current Google
            // layout. Give that nested panel a few bounded advances before
            // deciding the selected product has no stores.
            if (!moreStores?.found && sellerPanelRevealPasses < 4) {
              const [{ result: reveal } = {}] = await chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: revealGoogleProductSellerPanel,
              });
              sellerPanelRevealPasses += 1;
              diagnostics = { ...(diagnostics || {}), clicked, sellerPanel: reveal || null };
              if (reveal?.moved) {
                await sleep(175);
                continue;
              }
            }
            // Read independent seller surfaces concurrently, then scroll only
            // after that snapshot is complete. This cuts four serialized page
            // round trips down to two without changing what gets collected.
            const [selectedRead, allStoresRead, merchantRead] = await Promise.all([
              chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: extractGoogleSelectedProductOffers,
              }),
              chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: extractGoogleAllStoresOffers,
              }),
              chrome.scripting.executeScript({
                target: { tabId },
                world: 'ISOLATED',
                func: extractGoogleMerchantPanelOffers,
                args: [{ allowExpandedOverlay: true }],
              }),
            ]);
            const selectedProductBatch = selectedRead[0]?.result as OfferBatch | undefined;
            const allStoresBatch = allStoresRead[0]?.result as OfferBatch | undefined;
            const batch = merchantRead[0]?.result as OfferBatch | undefined;
            const [{ result: advancement } = {}] = await chrome.scripting.executeScript({
              target: { tabId },
              world: 'ISOLATED',
              func: advanceGoogleMerchantPanel,
            });
            if (
              selectedProductBatch?.diagnostics ||
              allStoresBatch?.diagnostics ||
              batch?.diagnostics ||
              advancement?.scroll
            ) {
              diagnostics = {
                ...(diagnostics || {}),
                ...(selectedProductBatch?.diagnostics || {}),
                ...(allStoresBatch?.diagnostics || {}),
                ...(batch?.diagnostics || {}),
                scroll: advancement?.scroll || null,
                clicked,
              };
            }
            const before = collected.size;
            collect(selectedProductBatch?.offers);
            collect(allStoresBatch?.offers);
            collect(batch?.offers);
            await drainNet();
            // Prefer Google's precise DOM merchant cards when they are present.
            // A short preview is not the full cluster, though, so fill it from
            // the detail-only response once fewer than three merchants appear.
            // A compact preview has no expansion control, so its DOM is not an
            // upper bound on the selected product's sellers. The detail response
            // was captured only after this exact card was activated; merge it on
            // every no-button layout, even when the preview happens to show 3+.
            const useDetailNetwork = moreStores?.found === false || collected.size < 3;
            const networkOffers = useDetailNetwork ? collectDetailNetworkOffers() : [];
            detailNetworkRead ||= useDetailNetwork;
            // Compact record of what the network returned (see buildNetCapture).
            // The full merchant-host/sample dump only runs under GSHOP_DEBUG, so
            // this pass no longer re-parses every response body every ~175ms.
            diagnostics = {
              ...(diagnostics || {}),
              netCapture: buildNetCapture(net, networkOffers.length),
            };
            stablePasses = collected.size > before ? 0 : stablePasses + 1;

            // Keep walking the virtualized panel until its own scroller is at the
            // bottom and two consecutive reads produce no new merchant links.
            // Some Google variants have no internal scroller; three stable reads
            // is then the safe completion signal.
            const scroll = advancement?.scroll;
            const compactPreviewReady = moreStores?.found !== false || detailNetworkRead;
            // "More stores" still on offer (and clicks left) means there are more
            // sellers to load — don't finish yet. A virtualized list scrolled to
            // its bottom is a hard "nothing more" signal and still completes, since
            // re-clicking resets stablePasses whenever a press adds sellers.
            const moreStoresStillAvailable =
              Boolean(moreStores?.found) && moreStoresClicks < MAX_MORE_STORES_CLICKS;
            const complete = scroll?.containers
              ? Boolean(scroll.atBottom && stablePasses >= 2)
              : !moreStoresStillAvailable && stablePasses >= 3 && compactPreviewReady;
            if (collected.size && complete) {
              return {
                status: 'cluster',
                tiles: [...collected.values()],
                diagnostics: diagnostics ?? undefined,
              };
            }
          } catch {
            /* panel may still be navigating */
          }
          await sleep(175);
        }
        await drainNet();
        if (collected.size < 3) collectDetailNetworkOffers();
        if (collected.size)
          return {
            status: 'cluster',
            tiles: [...collected.values()],
            diagnostics: diagnostics ?? undefined,
          };
      }
      await drainNet();
      const networkOfferDiagnostics = net.bodies.flatMap((b) =>
        extractOffersFromGoogleResponse(b.text),
      );
      // `clicked.clicked` means capture was switched to detail mode before the
      // selected card was activated. Even if Google's DOM panel never finishes
      // mounting, a priced direct merchant URL in that response is part of the
      // selected product's cluster and is safe to return.
      const detailNetworkTiles = clicked?.clicked
        ? networkOfferDiagnostics
            .filter((offer) => offer.url && offer.domain && offer.priceCents)
            .map((offer) => ({
              ...offer,
              title: clicked.bestTitle || targetTitle || query,
              raw: { ...(offer.raw ?? {}), source: 'google_detail_network' },
            }))
        : [];
      const netCapture = buildNetCapture(net);
      // The exact product card can open successfully before Google renders a
      // readable merchant row (or when it has just one seller). Preserve that
      // distinction: callers should show the page being compared, not report a
      // reader failure simply because there are no parsed competitor cards yet.
      return {
        status:
          tiles.length || detailNetworkTiles.length
            ? 'cluster'
            : selected || clicked?.clicked
              ? 'selected_empty'
              : 'empty',
        tiles: detailNetworkTiles.length ? detailNetworkTiles : tiles,
        diagnostics: { ...(diagnostics ?? {}), clicked, netCapture },
      };
    };

    // ── Walk the cards ───────────────────────────────────────────────────
    // Google splits one product's merchants across several cards, so several
    // are read — but all of them inside this one loaded page. Reloading the
    // same query per card was both wasted time and the traffic pattern that
    // gets a session challenged.
    const merged = new Map<string, GoogleTile>();
    const runs: ReaderRun[] = [];
    let cardsToRead = Math.max(1, maxCards);

    for (let index = 0; index < cardsToRead; index += 1) {
      if (index > 0) {
        if (Date.now() > deadline) break;
        // Get back to the grid WITHOUT a request. If that fails, stop reading
        // rather than reloading — one comparison must stay one search.
        const back = await chrome.scripting
          .executeScript({ target: { tabId }, world: 'ISOLATED', func: closeGoogleProductViewer })
          .then(([entry]) => entry?.result as { closed?: boolean; method?: string } | undefined)
          .catch(() => undefined);
        const ready = await pollPage(tabId, googleGridReadyState, { timeoutMs: 2000 });
        if (!ready?.opened) {
          console.log(
            `[gshop] could not return to the grid after card ${index} (${back?.method ?? 'no-op'}); stopping rather than reloading`,
          );
          break;
        }
        // Pace the clicks like a person reading a result before opening the next.
        await sleep(cardPacingMs);
      }

      const run = await readCard(index);
      runs.push(run);
      for (const tile of run.tiles) merged.set(`${tile.url}|${tile.priceCents ?? ''}`, tile);
      if (run.status === 'rate_limited' || run.status === 'blocked') break;
      if (navigatedAway) {
        console.log('[gshop] card needed a direct navigation; ending the walk here');
        break;
      }

      // How many candidates exist is only known once the first card has been
      // ranked, so the ceiling is applied from here on.
      if (index === 0) {
        const available = Number(run.diagnostics?.clicked?.candidateCount) || 1;
        cardsToRead = Math.min(cardsToRead, available);
      }
    }

    const first = runs[0];
    console.log(
      `[gshop] read ${runs.length} card(s) in one page load → ${merged.size} merchant rows`,
    );
    return {
      status: merged.size ? 'cluster' : (first?.status ?? 'empty'),
      tiles: [...merged.values()],
      diagnostics: {
        ...(first?.diagnostics ?? {}),
        cardsRead: runs.length,
        cardStatuses: runs.map((r) => r.status),
      },
      reason: first?.reason,
      region: first?.region,
    };
  } catch (err) {
    return {
      status: 'blocked',
      reason: String(err instanceof Error ? err.message : err).slice(0, 100),
      tiles: [],
    };
  } finally {
    if (attached) {
      try {
        chrome.debugger.onEvent.removeListener(onNet);
      } catch {
        /* ignore */
      }
    }
    if (attached) await dbgDetach(target).catch(() => undefined);
    await chrome.tabs.remove(tabId).catch(() => undefined);
    await trackReaderTab(tabId, false);
  }
}
