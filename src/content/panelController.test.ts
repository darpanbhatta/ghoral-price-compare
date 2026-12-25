// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';
import { startPanelController } from './panelController';

/**
 * Regression test for an intermittent hang introduced in 3.5.0.
 *
 * Before 3.5.0 the worker re-injected the panel script on every comparison, so
 * its `lastUrl` watcher was always in sync with the page at the moment of the
 * click. The script is now long-lived, which meant a URL change that happened
 * BEFORE the click but had not yet been seen by the 500ms poll would fire
 * mid-comparison, bump the revision, and silently discard the worker's answer —
 * leaving the panel spinning forever on a page that had loaded minutes earlier.
 */
type MessageListener = (
  message: { type?: string; product?: unknown },
  sender: unknown,
  sendResponse: (r: unknown) => void,
) => boolean;

let listeners: MessageListener[];
let compareCallback: ((result: unknown) => void) | null;
/**
 * The controller patches history.pushState/replaceState. A real storefront's
 * own scripts run in a different JavaScript world, so their navigations do NOT
 * go through that patch — only the 500ms poll sees them. Hold the unpatched
 * method so the tests can reproduce that.
 */
let navigateLikeTheSiteWould: (url: string) => void;

const result = {
  groups: [
    {
      item: { title: 'Adizero EVO SL', attributes: {} },
      offers: [
        {
          offerId: 'a',
          title: 'Adizero EVO SL',
          url: 'https://x.test/p',
          priceCents: 1000,
          currency: 'USD',
          seller: { slug: 'x', name: 'X', domain: 'x.test' },
        },
      ],
      relevance: 1,
      bestLandedCents: 1000,
      offerCount: 1,
      independentCount: 0,
    },
  ],
  sources: [],
  category: 'clothing',
  tookMs: 10,
  engine: 'google-shopping',
};

beforeEach(() => {
  vi.useFakeTimers();
  listeners = [];
  compareCallback = null;
  document.body.innerHTML = '';
  history.replaceState({}, '', '/product-a');
  const unpatched = history.replaceState.bind(history);
  navigateLikeTheSiteWould = (url) => unpatched({}, '', url);

  vi.stubGlobal('chrome', {
    runtime: {
      getManifest: () => ({ version: '3.5.0' }),
      getURL: (p: string) => `chrome-extension://test/${p}`,
      onMessage: { addListener: (fn: MessageListener) => listeners.push(fn) },
      sendMessage: (msg: { type?: string }, cb: (r: unknown) => void) => {
        if (msg.type === 'GHORAL_COMPARE') compareCallback = cb;
      },
      lastError: undefined,
    },
  });
});

/** Drive the same message the worker sends after reading the clicked product. */
function pressCompare() {
  // `act` flushes React's scheduler, which the panel renders through.
  act(() => {
    for (const fn of listeners) {
      fn(
        { type: 'GHORAL_MANUAL_COMPARE_V3', product: { title: 'Adizero EVO SL' } },
        {},
        () => undefined,
      );
    }
  });
}

const panelText = () => document.getElementById('ghoral-root')?.shadowRoot?.textContent ?? '';

test('a URL change that predates the click does not discard the answer', () => {
  startPanelController();

  // The shopper navigated within the SPA and then pressed compare before the
  // 500ms poll had noticed. This is the exact race that used to hang.
  navigateLikeTheSiteWould('/product-b');
  pressCompare();
  expect(panelText()).toContain('Finding the best deal');

  // The poll now runs mid-comparison — it must not tear the comparison down.
  act(() => {
    vi.advanceTimersByTime(1500);
  });
  expect(compareCallback).not.toBeNull();
  act(() => {
    compareCallback!(result);
  });

  expect(panelText()).toContain('Adizero EVO SL');
  expect(panelText()).not.toContain('Finding the best deal');
});

test('a URL change DURING a comparison still tears the panel down', () => {
  startPanelController();
  pressCompare();
  expect(panelText()).toContain('Finding the best deal');

  // A genuine navigation away mid-read: the answer is for a page the shopper
  // has left, so it must be discarded and the panel removed.
  navigateLikeTheSiteWould('/somewhere-else');
  act(() => {
    vi.advanceTimersByTime(600);
  });

  expect(document.getElementById('ghoral-root')).toBeNull();
});
