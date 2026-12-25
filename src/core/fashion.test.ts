import { expect, test } from 'vitest';
import {
  extractAudience,
  extractGarment,
  extractSignatureAthlete,
  extractSurface,
} from './fashion';

test('treats FG and firm ground as the same cleat surface', () => {
  expect(extractSurface('Morelia Neo V Beta Made in Japan FG Soccer Cleats')).toBe('fg');
  expect(extractSurface('Morelia Neo V Beta Made in Japan Firm Ground Soccer Cleats')).toBe('fg');
});

test('canonicalizes apparel garment synonyms from product URL slugs', () => {
  expect(
    extractGarment(
      'Trefoil Essentials Woven https://www.adidas.com/us/trefoil-essentials-woven-pants',
    ),
  ).toBe('pants');
  expect(extractGarment('Trefoil Essentials Woven Track Top')).toBe('jacket');
  expect(extractGarment('Relaxed fit chino trousers')).toBe('pants');
  expect(extractGarment('Women’s cropped top')).toBeNull();
  expect(extractGarment('Woven jacket and pants set')).toBe('set');
});

test('audience only resolves explicit mens womens or youth terms', () => {
  expect(extractAudience("Men's Trefoil Essentials Jacket")).toBe('men');
  expect(extractAudience("Women's Trefoil Essentials Jacket")).toBe('women');
  expect(extractAudience('Kids Trefoil Essentials Jacket')).toBe('youth');
  expect(extractAudience('Trefoil Essentials Jacket')).toBeNull();
});

test('named athlete distinguishes a signature boot from the standard model', () => {
  expect(extractSignatureAthlete('Mizuno Alpha 3 João Félix firm-ground cleats')).toBe(
    'joao felix',
  );
  expect(extractSignatureAthlete('Mizuno Alpha 3 firm-ground cleats')).toBeNull();
});
