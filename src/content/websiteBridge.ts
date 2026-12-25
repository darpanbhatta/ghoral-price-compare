// Companion bridge for ghoralai.com. A regular webpage cannot read Google's
// Shopping seller panel; this content script can ask the installed extension
// to run its existing Chrome-session comparison and return the result.
//
// The origin allowlist is enforced three times over — in the manifest's
// content-script matches, here, and again in the worker's message router —
// because this is the one path where a page can ask the extension to act.

import type { ComparisonResult } from '../core/types';

declare global {
  var __ghoralWebsiteBridgeLoaded: boolean | undefined;
}

interface BridgeRequest {
  channel?: string;
  type?: string;
  title?: unknown;
  requestId?: unknown;
}

(() => {
  if (window.top !== window || globalThis.__ghoralWebsiteBridgeLoaded) return;
  globalThis.__ghoralWebsiteBridgeLoaded = true;

  const ALLOWED_ORIGINS = new Set(
    import.meta.env.DEV
      ? ['https://ghoralai.com', 'https://www.ghoralai.com', 'http://localhost:5173']
      : ['https://ghoralai.com', 'https://www.ghoralai.com'],
  );
  if (!ALLOWED_ORIGINS.has(location.origin)) return;

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data as BridgeRequest;
    if (data?.channel !== 'ghoral-web-extension' || data.type !== 'compare') return;
    const title = typeof data.title === 'string' ? data.title.trim() : '';
    if (!title || title.length > 200 || typeof data.requestId !== 'string') return;

    window.postMessage(
      {
        channel: 'ghoral-web-extension',
        type: 'compare-started',
        requestId: data.requestId,
      },
      location.origin,
    );

    chrome.runtime.sendMessage(
      { type: 'GHORAL_WEB_COMPARE', title },
      (response: (ComparisonResult & { error?: string }) | undefined) => {
        const error = chrome.runtime.lastError?.message || response?.error;
        window.postMessage(
          {
            channel: 'ghoral-web-extension',
            type: 'compare-result',
            requestId: data.requestId,
            result: error ? null : response,
            error: error || null,
          },
          location.origin,
        );
      },
    );
  });
})();
