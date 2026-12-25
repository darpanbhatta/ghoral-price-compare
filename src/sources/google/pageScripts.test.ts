// @vitest-environment jsdom
import { describe, expect, test } from 'vitest';
import * as pageScripts from './pageScripts';

/**
 * These functions are stringified by `chrome.scripting.executeScript({ func })`
 * and evaluated inside Google's page, where the extension's module scope does
 * not exist. Factoring a shared helper out of two of them therefore produces a
 * ReferenceError in the page and an apparently EMPTY seller cluster — a silent
 * failure that looks like "Google had no other sellers".
 *
 * So re-create the page's conditions: take each function's source, rebuild it in
 * a fresh scope that can see nothing but globals, and run it. Anything the
 * function closed over blows up here instead of in production.
 */
function reconstitute<T extends (...args: never[]) => unknown>(fn: T): T {
  // `new Function` gets no access to this module's scope — exactly like the page.
  // That is the whole point of this test, so the implied-eval rule is waived
  // here and nowhere else.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`"use strict"; return (${fn.toString()});`)() as T;
}

const INJECTED = Object.entries(pageScripts).filter(([, value]) => typeof value === 'function') as [
  string,
  (...args: never[]) => unknown,
][];

test('every export is an injectable function', () => {
  expect(INJECTED.map(([name]) => name).sort()).toEqual([
    'advanceGoogleMerchantPanel',
    'closeGoogleProductViewer',
    'extractGoogleAllStoresOffers',
    'extractGoogleMerchantPanelOffers',
    'extractGoogleSelectedProductOffers',
    'extractGoogleShoppingTiles',
    'findGoogleMoreStoresControl',
    'googleGridReadyState',
    'openBestGoogleShoppingProduct',
    'revealGoogleProductSellerPanel',
    'selectedGoogleProductPanelState',
  ]);
});

describe.each(INJECTED)('%s', (_name, fn) => {
  test('is self-contained: survives being rebuilt with no module scope', () => {
    const injected = reconstitute(fn);
    // An empty page is the harshest realistic input: nothing matches, so every
    // branch that reaches for a helper it does not own will throw.
    expect(() => injected()).not.toThrow();
  });
});

test('reads tiles off a minimal Shopping-shaped page', () => {
  document.body.innerHTML = `
    <div class="tile">
      <a href="https://zappos.com/p/trefoil-jacket">
        <div role="heading">adidas Trefoil Essentials Woven Jacket</div>
      </a>
      <span>$65.00</span>
    </div>`;
  const read = reconstitute(pageScripts.extractGoogleShoppingTiles)() as {
    tiles: { title: string; domain: string; priceCents: number | null }[];
  };
  const tile = read.tiles.find((t) => t.domain === 'zappos.com');
  expect(tile?.title).toBe('adidas Trefoil Essentials Woven Jacket');
  expect(tile?.priceCents).toBe(6500);
});

/**
 * Google routinely splits one product's merchants across several cards — the
 * same item reappears beside or below the top card carrying a different subset
 * of sellers. The reader used to consider only the top two cards plus the single
 * best title match, so a third matching card was silently dropped and its
 * sellers never appeared in the comparison.
 */
function shoppingGridWith(headings: string[]): void {
  document.body.innerHTML = headings
    .map(
      (heading, i) => `
      <div class="tile">
        <a href="https://store${i}.test/p/${i}"><div role="heading">${heading}</div></a>
        <span>$${100 + i}.00</span>
      </div>`,
    )
    .join('');
}

const openBest = () => reconstitute(pageScripts.openBestGoogleShoppingProduct);

test('every matching card in the first two rows becomes a candidate', () => {
  // Four cards for the same boot, plus one clearly different product.
  shoppingGridWith([
    'Nike Mercurial Superfly 10 Elite FG',
    'Nike Mercurial Superfly 10 Elite FG Soccer Cleats',
    'Nike Mercurial Superfly 10 Elite Firm Ground Cleat',
    'Nike Air Force 1 Low White',
  ]);

  const report = openBest()('Nike Mercurial Superfly 10 Elite FG') as {
    candidateCount: number;
    twoRowMatches: number;
    tiedTitles: string[];
  };

  // All three Superfly cards are candidates; the Air Force 1 is not.
  expect(report.candidateCount).toBeGreaterThanOrEqual(3);
  expect(report.twoRowMatches).toBeGreaterThanOrEqual(3);
  expect(report.tiedTitles.join(' | ')).not.toContain('Air Force');
});

test('a single matching card still yields exactly one candidate', () => {
  shoppingGridWith(['Nike Mercurial Superfly 10 Elite FG', 'Adidas Predator Elite FG']);

  const report = openBest()('Nike Mercurial Superfly 10 Elite FG') as {
    candidateCount: number;
    tiedTitles: string[];
  };

  expect(report.candidateCount).toBe(1);
  expect(report.tiedTitles.join(' | ')).not.toContain('Predator');
});

/**
 * A Shopping grid for one boot is mostly that boot's OWN siblings. Widening the
 * candidate window must widen how many correct-variant cards are considered —
 * never which variants count as correct. This grid is a real one, for
 * "F50 Hyperfast Elite Firm Ground Soccer Cleats JR5386".
 */
test('sibling variants in the first two rows are not candidates', () => {
  shoppingGridWith([
    // Row 1
    'adidas F50 Hyperfast Pro Firm Ground Soccer Cleats',
    'adidas F50 Hyperfast League Laceless Firm Ground Soccer Cleats',
    'adidas Kids F50 Hyperfast Elite FG Soccer Cleats',
    'adidas F50 Hyperfast Elite Firm Ground Soccer Cleats',
    'adidas F50 Hyperfast Elite Low-Top Soccer Cleats',
    // Row 2
    'adidas F50 Hyperfast Elite Artificial Grass Soccer Cleats',
    'adidas F50 Hyperfast Elite FG Soccer Cleats',
    'adidas F50 Hyperfast Elite Fg World Cup Soccer Cleats',
  ]);

  const report = openBest()(
    'adidas F50 Hyperfast Elite Firm Ground Soccer Cleats',
    false,
    0,
    'fg', // targetSurface
    null, // targetStyleCode
    'elite', // targetTier
    null,
    'men', // targetAudience
    null,
    null,
    null,
    true, // sourceFootwear
  ) as { candidateCount: number; twoRowMatches: number; tiedTitles: string[] };

  // Headings come back normalised: lower-cased, with soleplate codes spelled
  // out ("FG" -> "firm ground").
  const titles = report.tiedTitles.join(' | ');
  // Wrong tier, wrong surface, wrong audience — all siblings, all excluded.
  expect(titles).not.toContain('pro firm ground');
  expect(titles).not.toContain('league laceless');
  expect(titles).not.toContain('artificial grass');
  expect(titles).not.toContain('kids');
  // The genuine SECOND listing of the same boot is reached — that is the whole
  // point of looking past the first two cards. It normalises to the same title
  // as the target, so it shows up as a duplicate in the candidate list.
  const sameBoot = report.tiedTitles.filter(
    (t) => t === 'adidas f50 hyperfast elite firm ground soccer cleats',
  );
  expect(sameBoot.length).toBeGreaterThanOrEqual(2);
});

test('the two positional cards stay at the head of the candidate list', () => {
  // Card 1 is a deliberately thin title; a pure best-match ordering would
  // demote it. Google ranked it first, so it must still be opened first.
  shoppingGridWith([
    'adidas F50 Hyperfast Elite FG',
    'adidas F50 Hyperfast Elite Firm Ground Cleats',
    'adidas F50 Hyperfast Elite Firm Ground Soccer Cleats',
    'adidas F50 Hyperfast Elite Firm Ground Soccer Cleats Mens',
  ]);

  const report = openBest()(
    'adidas F50 Hyperfast Elite Firm Ground Soccer Cleats',
    false,
    0,
    'fg',
    null,
    'elite',
    null,
    null,
    null,
    null,
    null,
    true,
  ) as { candidateCount: number; tiedTitles: string[] };

  expect(report.tiedTitles[0]).toBe('adidas f50 hyperfast elite firm ground');
  expect(report.tiedTitles[1]).toBe('adidas f50 hyperfast elite firm ground cleats');
  // …and the rest of the row is still reachable behind them.
  expect(report.candidateCount).toBe(4);
});
