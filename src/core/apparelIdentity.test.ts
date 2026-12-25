import { expect, test } from 'vitest';
import { classifyOfferMatch } from './resolve';
import type { Audience, Offer } from './types';

const offer = (
  title: string,
  { audience, url }: { audience?: Audience; url?: string } = {},
): Offer => ({
  title,
  url: url ?? 'https://example.test/product',
  brand: 'adidas',
  priceCents: 100,
  currency: 'USD',
  seller: { slug: 'example', name: 'Example', domain: 'example.com' },
  attributes: audience ? { audience } : undefined,
});

test('shared apparel collection rejects a different explicit garment', () => {
  const target = offer("adidas Men's Trefoil Essentials Woven Jacket", {
    url: 'https://www.adidas.com/us/trefoil-essentials-woven-jacket',
  });
  const pants = offer("adidas Men's Trefoil Essentials Woven Pants", {
    url: 'https://www.adidas.com/us/trefoil-essentials-woven-pants',
  });
  expect(classifyOfferMatch(target, pants).disposition).toBe('reject');
});

test('shared garment rejects an explicit mens womens or youth conflict', () => {
  const target = offer("adidas Men's Trefoil Essentials Woven Jacket");
  expect(
    classifyOfferMatch(target, offer("adidas Women's Trefoil Essentials Woven Jacket")).disposition,
  ).toBe('reject');
  expect(
    classifyOfferMatch(target, offer('adidas Kids Trefoil Essentials Woven Jacket')).disposition,
  ).toBe('reject');
});
