// NOTE ON THIS FILENAME: extension entry points must not share a basename.
// Rollup names a chunk after its entry file, so two `index.ts` entries collide
// into one chunk and crxjs can wire a loader to the wrong one — which silently
// runs content-script code inside the service worker. scripts/verify-build.mjs
// fails the build if that ever happens again.
// Service-worker entry point.
//
// Everything here is wiring: lifecycle hooks, the message router, and the two
// ways a shopper starts a comparison (the on-page deer button, and the toolbar
// icon). The comparison itself lives in compare.ts.

import { compareOnce } from './compare';
import { EXTENSION_BUILD, GHORAL_WEB_ORIGINS } from './constants';
import { startManualComparison } from './pageReader';
import { cleanupAbandonedGoogleReaderTabs } from './readerTabs';
import type { ComparisonResult, DetectedProduct } from '../core/types';

/** Messages the worker answers. Anything else is ignored. */
type WorkerMessage =
  | { type: 'GHORAL_WEB_COMPARE'; title: string }
  | { type: 'GHORAL_LAUNCH_COMPARE' }
  | { type: 'GHORAL_POPUP_COMPARE'; tabId: number }
  | { type: 'GHORAL_COMPARE'; build: string; product: DetectedProduct };

type WorkerResponse = ComparisonResult | { ok: true } | { error: string; requiresReload?: boolean };

chrome.runtime.onStartup.addListener(() => {
  void cleanupAbandonedGoogleReaderTabs();
});
chrome.runtime.onInstalled.addListener(() => {
  void cleanupAbandonedGoogleReaderTabs();
});

chrome.runtime.onMessage.addListener(
  (
    msg: WorkerMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: WorkerResponse) => void,
  ) => {
    if (msg.type === 'GHORAL_WEB_COMPARE') {
      let origin = '';
      try {
        origin = new URL(sender.url || '').origin;
      } catch {
        // Rejected immediately below: a sender with no parseable origin is
        // never on the allowlist.
      }
      const title = typeof msg.title === 'string' ? msg.title.trim() : '';
      if (!GHORAL_WEB_ORIGINS.has(origin) || !title || title.length > 200) {
        sendResponse({ error: 'This comparison request is not allowed.' });
        return false;
      }
      // There is no source store on Ghoral itself. The title selected on the
      // website becomes the identity target, while Google Shopping's seller
      // cluster supplies every comparable seller offer.
      compareOnce({
        title,
        url: `${origin}/search`,
        domain: new URL(origin).hostname.replace(/^www\./, ''),
        availability: null,
        fromWebsite: true,
      })
        .then(sendResponse)
        .catch((err: unknown) =>
          sendResponse({ error: err instanceof Error ? err.message : 'compare failed' }),
        );
      return true;
    }

    // The deer button (sender is the page) and the popup (sender is an
    // extension page, so it names the tab explicitly) reach the same path.
    if (msg.type === 'GHORAL_LAUNCH_COMPARE' || msg.type === 'GHORAL_POPUP_COMPARE') {
      const tabId = msg.type === 'GHORAL_POPUP_COMPARE' ? msg.tabId : sender.tab?.id;
      if (tabId == null) {
        sendResponse({ error: 'Open a product page before comparing.' });
        return false;
      }
      startManualComparison(tabId)
        .then(() => sendResponse({ ok: true }))
        .catch((err: unknown) =>
          sendResponse({
            error: err instanceof Error ? err.message : 'Could not start Ghoral on this page.',
          }),
        );
      return true;
    }

    if (msg.type === 'GHORAL_COMPARE') {
      // Reloading an unpacked extension restarts its worker but does not
      // replace the content script already injected into an open tab. Never let
      // an old page detector feed a new matcher — its selectors may identify a
      // cart widget or another page fragment as the source product.
      if (msg.build !== EXTENSION_BUILD) {
        console.warn(
          `[ghoral] page detector build ${msg.build || 'unknown'} differs from worker ${EXTENSION_BUILD}; reload the tab`,
        );
        sendResponse({ error: 'Page needs reload after extension update.', requiresReload: true });
        return false;
      }
      compareOnce(msg.product, { tabId: sender.tab?.id })
        .then(sendResponse)
        .catch((err: unknown) =>
          sendResponse({ error: err instanceof Error ? err.message : 'compare failed' }),
        );
      return true;
    }

    return false;
  },
);

// The toolbar icon opens the popup (see manifest.config.ts), so there is no
// chrome.action.onClicked handler: the popup is where the shopper turns the
// reader on and where a comparison can be started for a page the launcher does
// not appear on. It talks to this worker with GHORAL_POPUP_COMPARE above.
