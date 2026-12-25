// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { Panel, type PanelState } from './Panel';
import type { ComparisonResult, DetectedProduct, Offer } from '../../../core/types';

const noop = () => undefined;

const offer = (domain: string, name: string, priceCents: number): Offer => ({
  offerId: `${domain}:1`,
  title: 'Trefoil Essentials Woven Jacket',
  url: `https://${domain}/p/1`,
  priceCents,
  currency: 'USD',
  seller: { slug: domain, name, domain },
});

const product: DetectedProduct = {
  title: 'Trefoil Essentials Woven Jacket',
  domain: 'adidas.com',
  priceCents: 8000,
};

function result(offers: Offer[]): ComparisonResult {
  return {
    groups: [
      {
        item: { title: 'Trefoil Essentials Woven Jacket', attributes: {} },
        offers,
        relevance: 1,
        bestLandedCents: offers[0]?.priceCents ?? null,
        offerCount: offers.length,
        independentCount: 0,
      },
    ],
    sources: [],
    category: 'clothing',
    tookMs: 1200,
    engine: 'google-shopping',
  };
}

function show(state: PanelState) {
  return render(
    <Panel
      state={state}
      iconUrl=""
      onExpand={noop}
      onCollapse={noop}
      onClose={noop}
      onRetry={noop}
    />,
  );
}

test('quantifies the saving against the store the shopper is on', () => {
  show({
    kind: 'results',
    product,
    result: result([offer('zappos.com', 'Zappos', 6500), offer('adidas.com', 'adidas', 8000)]),
  });
  expect(screen.getByText(/Save \$15 at Zappos/)).toBeDefined();
  expect(screen.getByText('This page')).toBeDefined();
  expect(screen.getByText('Best deal')).toBeDefined();
});

test('says so plainly when the page already has the lowest price', () => {
  show({
    kind: 'results',
    product,
    result: result([offer('adidas.com', 'adidas', 8000), offer('zappos.com', 'Zappos', 9500)]),
  });
  expect(screen.getByText(/lowest listed price across 2 sellers/)).toBeDefined();
});

test('a single-listing cluster is reported as such, not as a failure', () => {
  show({
    kind: 'results',
    product,
    result: result([offer('adidas.com', 'adidas', 8000)]),
  });
  expect(screen.getByText(/only listing we found/)).toBeDefined();
});

test('an offer with no price reads as unavailable rather than $0', () => {
  const priceless = { ...offer('adidas.com', 'adidas', 0), priceCents: null };
  show({ kind: 'results', product: { ...product, priceCents: null }, result: result([priceless]) });
  expect(screen.getByText('Price unavailable')).toBeDefined();
});

test('a failure keeps its retry affordance only when retrying can help', () => {
  const { unmount } = show({ kind: 'failure', message: 'Reader hiccup', canRetry: true });
  expect(screen.getByText('Try again')).toBeDefined();
  unmount();

  show({
    kind: 'failure',
    message: 'Ghoral was updated. Refresh this page once.',
    canRetry: false,
  });
  expect(screen.queryByText('Try again')).toBeNull();
});
