// The comparison lifecycle on the page: detect → ask the worker → render.
//
// Behaviour only. Every pixel is drawn by views/Panel; this decides which
// PanelState the panel is in and when it goes away.

import { createElement } from 'react';
import { createShadowMount, type ShadowMount } from './mount';
import { detectProduct } from './detect';
import { Panel, type PanelState } from './views/Panel/Panel';
import panelCss from './views/Panel/Panel.css?inline';
import offerRowCss from './views/OfferRow/OfferRow.css?inline';
import type { ComparisonResult, DetectedProduct } from '../core/types';

/** How long to keep watching a hydrating SPA for a product before giving up. */
const DETECTION_DEADLINE_MS = 15_000;

export function startPanelController(): void {
  // Read at start-up rather than at module scope: a module-level `chrome.*`
  // access runs the moment the bundle is imported, which makes the module
  // unloadable anywhere `chrome` is not yet defined.
  const EXTENSION_BUILD = chrome.runtime.getManifest().version;

  let mount: ShadowMount | null = null;
  let product: DetectedProduct | null = null;
  let lastResult: ComparisonResult | null = null;
  let comparisonRevision = 0;
  let activeProductKey = '';
  let detectionTimer: ReturnType<typeof setTimeout> | null = null;
  let detectionObserver: MutationObserver | null = null;
  let lastUrl = location.href;

  const iconUrl = (() => {
    try {
      return chrome.runtime.getURL('icon48.png');
    } catch {
      return '';
    }
  })();

  function show(state: PanelState) {
    mount ??= createShadowMount({
      id: 'ghoral-root',
      hostStyle: 'all:initial;position:fixed;z-index:2147483647;bottom:20px;right:20px;',
      css: [panelCss, offerRowCss],
      parent: document.body,
    });
    mount.render(
      createElement(Panel, {
        state,
        iconUrl,
        onExpand: () => show(lastResult ? results(lastResult) : { kind: 'loading' }),
        onCollapse: () => show({ kind: 'collapsed' }),
        onClose: removePanel,
        // Retry means two different things, and conflating them loses work.
        // After a FAILURE the page read is suspect, so start over from
        // detection. After a completed no-match the product identity was read
        // fine — only the search came back empty — so re-run just the search.
        onRetry: state.kind === 'noMatches' ? retryComparison : retryFromScratch,
      }),
    );
  }

  function results(result: ComparisonResult): PanelState {
    lastResult = result;
    return { kind: 'results', product, result };
  }

  function removePanel() {
    mount?.destroy();
    mount = null;
    lastResult = null;
  }

  function retryFromScratch() {
    comparisonRevision += 1;
    activeProductKey = '';
    removePanel();
    init();
  }

  function retryComparison() {
    comparisonRevision += 1;
    activeProductKey = '';
    if (product) startComparison(product);
    else retryFromScratch();
  }

  function productKey(detected: DetectedProduct | null): string {
    return `${detected?.url || location.href}|${String(detected?.title || '')
      .trim()
      .toLowerCase()}`;
  }

  function stopDetection() {
    if (detectionTimer) clearTimeout(detectionTimer);
    detectionTimer = null;
    detectionObserver?.disconnect();
    detectionObserver = null;
  }

  function startComparison(detected: DetectedProduct) {
    const revision = ++comparisonRevision;
    const productUrl = location.href;
    // Re-sync the navigation watcher to the URL we are about to compare.
    //
    // Before 3.5.0 the panel was re-injected from the worker on every compare,
    // so `lastUrl` was always the current URL at that moment. Now this script
    // is long-lived, and a URL change that happened BEFORE the click but has
    // not been picked up by the 500ms poll yet would fire onNav mid-comparison,
    // bump the revision, and silently discard the answer — leaving the panel
    // spinning. Re-syncing here restores the old guarantee.
    lastUrl = location.href;
    activeProductKey = productKey(detected);
    stopDetection();
    product = detected;
    show({ kind: 'loading' });

    chrome.runtime.sendMessage(
      { type: 'GHORAL_COMPARE', build: EXTENSION_BUILD, product },
      (result: (ComparisonResult & { requiresReload?: boolean }) | undefined) => {
        // A prior product's async answer must never erase or replace the panel
        // after the storefront navigates to another PDP.
        if (revision !== comparisonRevision || location.href !== productUrl) return;

        if (chrome.runtime.lastError || !result || result.error) {
          // Surface the real reason instead of a stale "backend" message: the
          // worker reports its own errors in result.error (for example a
          // still-running comparison), and a closed message port (lastError,
          // usually the service worker being suspended mid-compare) gets an
          // honest description rather than blaming a backend.
          const reason =
            result?.error ||
            (chrome.runtime.lastError
              ? 'The comparison stopped before it finished — the extension may have been busy or suspended. Try again.'
              : 'The comparison did not complete. Try again.');
          show({
            kind: 'failure',
            message: result?.requiresReload
              ? 'Ghoral was updated. Refresh this product page once.'
              : reason,
            canRetry: !result?.requiresReload,
          });
          return;
        }

        // This is a price-comparison panel, not a generic search-results widget.
        // Keep a completed no-match visible so the shopper can verify the title
        // that was searched instead of mistaking it for a failed click. A
        // one-row result is still a useful completed comparison: it is the
        // verified price and link for the exact page the shopper is on. Only
        // use the empty state when the worker genuinely could not return any
        // offer at all.
        const hasOffer = result.groups.some((group) => group.offers.length);
        if (!hasOffer) {
          lastResult = result;
          show({ kind: 'noMatches', product, result });
          return;
        }
        if (product) product.category = result.category || product.category;
        show(results(result));
      },
    );
  }

  // A number of storefronts serve the PDP shell first, then insert title/price
  // data through client-side hydration. Watch only until a product is found,
  // and cap the work so ordinary pages stay inert after their initial load.
  function init() {
    stopDetection();
    show({ kind: 'loading' });
    const pageUrl = location.href;
    const deadline = Date.now() + DETECTION_DEADLINE_MS;
    let checking = false;

    const check = () => {
      detectionTimer = null;
      if (checking || location.href !== pageUrl) return;
      checking = true;
      const detected = detectProduct();
      checking = false;
      if (detected) {
        if (productKey(detected) === activeProductKey) return;
        startComparison(detected);
        return;
      }
      if (Date.now() >= deadline) {
        stopDetection();
        show({
          kind: 'failure',
          message: `Ghoral v${EXTENSION_BUILD} could not read a product title from this page. Open a product detail page, then press Compare item again.`,
          canRetry: true,
        });
        return;
      }
      detectionTimer = setTimeout(check, 500);
    };

    // This catches hydration immediately; the timer is a fallback for sites
    // that update text without a useful child-list mutation.
    detectionObserver = new MutationObserver(() => {
      if (!detectionTimer) check();
    });
    detectionObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    check();
  }

  // Lightweight SPA-navigation detection: hook the history API and re-check
  // only when the URL actually changes, tearing the panel down in between.
  const onNav = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    comparisonRevision += 1;
    activeProductKey = '';
    stopDetection();
    removePanel();
  };
  for (const method of ['pushState', 'replaceState'] as const) {
    // Wrapping a built-in is the point here; `this` is re-bound explicitly on
    // the line below, which is what the unbound-method rule is asking for.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
      const result = original.apply(this, args);
      onNav();
      return result;
    };
  }
  window.addEventListener('popstate', onNav);
  window.addEventListener('hashchange', onNav);
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener?.('navigate', () =>
    setTimeout(onNav, 0),
  );
  // Site scripts run in a different JavaScript world, so replacing the history
  // methods above is not reliable on every SPA. A tiny URL poll catches the
  // same navigation regardless of how the store performed it.
  const navigationPoll = setInterval(onNav, 500);
  window.addEventListener('pagehide', () => clearInterval(navigationPoll), { once: true });

  // Manual mode: a comparison starts only when the shopper asks for one — via
  // the on-page mark or the popup. A fresh read runs every time, so the item
  // compared is always the one currently chosen.
  chrome.runtime.onMessage.addListener(
    (
      message: { type?: string; product?: DetectedProduct },
      _sender,
      sendResponse: (response: { ok: true }) => void,
    ) => {
      if (message.type !== 'GHORAL_MANUAL_COMPARE_V3') return false;
      comparisonRevision += 1;
      activeProductKey = '';
      removePanel();
      if (message.product?.title) {
        // The worker read this title directly from the shopper's current DOM.
        // Preserve the current URL/domain here rather than trusting stale data.
        startComparison({
          ...message.product,
          url: location.href.split('?')[0],
          domain: location.hostname.replace(/^www\./, ''),
        });
      } else {
        init();
      }
      sendResponse({ ok: true });
      return false;
    },
  );
}
