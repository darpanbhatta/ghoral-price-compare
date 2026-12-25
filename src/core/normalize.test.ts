import { expect, test } from 'vitest';
import { normalizeTitle } from './normalize';

test('spells out football-footwear surface abbreviations', () => {
  expect(normalizeTitle('Nike Mercurial Superfly 10 Elite FG Cleats')).toBe(
    'nike mercurial superfly 10 elite firm ground cleats',
  );
  expect(normalizeTitle('adidas Predator Elite FG/MG Football Boots')).toBe(
    'adidas predator elite firm ground multi ground football boots',
  );
  expect(normalizeTitle('Nike Tiempo Legend 10 AG')).toBe(
    'nike tiempo legend 10 artificial ground',
  );
});

test('does not expand abbreviations outside football footwear context', () => {
  expect(normalizeTitle('AG Jeans The Everett')).toBe('ag jeans the everett');
});
