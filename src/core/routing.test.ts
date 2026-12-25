import { expect, test } from 'vitest';
import { shouldUseGoogleShopping, type RoutingInput } from './routing';

test('Google Shopping routing is limited to fashion and footwear', () => {
  const cases: [label: string, product: RoutingInput, expected: boolean][] = [
    [
      'jersey',
      { title: 'Argentina Home Jersey', category: 'clothing', fashionCategory: 'apparel' },
      true,
    ],
    [
      'cleat',
      { title: 'Nike Mercurial Superfly 11 Elite', category: 'general', fashionCategory: 'cleats' },
      true,
    ],
    [
      'moisturizer',
      { title: 'Daily Facial Moisturizer SPF 30', category: 'beauty', fashionCategory: null },
      false,
    ],
    ['laptop', { title: 'MacBook Air 13-inch', category: 'tech', fashionCategory: null }, false],
    ['title-less page', { title: '', category: 'general', fashionCategory: null }, false],
  ];
  for (const [label, product, expected] of cases) {
    expect(shouldUseGoogleShopping(product), label).toBe(expected);
  }
});
