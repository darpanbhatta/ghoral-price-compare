import { expect, test } from 'vitest';
import { resolveAudience } from './audience';

/**
 * Each case below is the shape a real storefront actually publishes. The point
 * of the module is that only Nike puts the department in the title — reading
 * only titles silently disables the audience gate on most of the allowlist.
 */

test('adidas: department is in the breadcrumb trail, not the title', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Men / Shoes / Soccer',
      url: 'https://www.adidas.com/us/f50-hyperfast-elite-firm-ground-soccer-cleats/JR5386.html',
      title: 'F50 Hyperfast Elite Firm Ground Soccer Cleats',
    }),
  ).toBe('men');
});

test('adidas kids: the trail is the only thing that says so', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Kids / Shoes / Soccer',
      url: 'https://www.adidas.com/us/f50-hyperfast-elite-firm-ground-soccer-cleats/JR5387.html',
      title: 'F50 Hyperfast Elite Firm Ground Soccer Cleats',
    }),
  ).toBe('youth');
});

test('nike: the title states it, and still resolves', () => {
  expect(
    resolveAudience({
      breadcrumbs: null,
      url: 'https://www.nike.com/t/mercurial-superfly-10-elite-fg',
      title: "Nike Mercurial Superfly 10 Elite Men's Firm-Ground Soccer Cleats",
    }),
  ).toBe('men');
});

test('a URL path department is read when the trail is missing', () => {
  expect(
    resolveAudience({ url: 'https://www.zara.com/us/en/womens-coats-l1000.html', title: 'Coat' }),
  ).toBe('women');
});

test('structured data outranks everything', () => {
  expect(
    resolveAudience({
      declared: 'women',
      breadcrumbs: 'Home / Men / Shoes',
      title: "Men's Trainers",
    }),
  ).toBe('women');
});

test('a trail naming two departments is skipped, not guessed from', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Men / Women',
      title: "Kids' Samba OG",
    }),
  ).toBe('youth');
});

test('an explicit unisex ends the search — no department to match on', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Unisex / Shoes',
      title: "Men's Samba OG",
    }),
  ).toBeNull();
});

test('a page that never states a department returns null, not a guess', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Shoes / Soccer',
      url: 'https://example.test/p/JR5386.html',
      title: 'F50 Hyperfast Elite Firm Ground Soccer Cleats',
    }),
  ).toBeNull();
});

test('"womens" is never read as "mens"', () => {
  expect(resolveAudience({ breadcrumbs: 'Home / Womens / Shoes' })).toBe('women');
});

test('the kids vocabulary covers how stores actually write it', () => {
  for (const trail of [
    'Home / Big Kids / Shoes',
    'Home / Boys / Cleats',
    'Home / Girls / Cleats',
    'Home / Junior / Football Boots',
    'Home / Youth / Soccer',
    'Home / Toddler / Shoes',
    'Home / Grade School / Basketball',
  ]) {
    expect(resolveAudience({ breadcrumbs: trail }), trail).toBe('youth');
  }
});

test('description is a last resort, below the trail', () => {
  expect(
    resolveAudience({
      breadcrumbs: 'Home / Women / Tops',
      description: "Also available in men's sizes.",
    }),
  ).toBe('women');
});
