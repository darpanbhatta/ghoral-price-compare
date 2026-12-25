// Query relevance — does this result actually answer what was searched for?
// Matching decides whether two listings are the same product; this decides
// whether that product is the one the shopper is looking at. Without it, a
// loosely-related listing becomes a confident price comparison for the wrong
// item (the "$400 jacket for a different jacket" failure).

import { titleTokens, normalizeText, extractBrand } from './normalize';

const GENERIC_TERMS = new Set([
  'jacket',
  'coat',
  'shirt',
  'tee',
  'tshirt',
  'hoodie',
  'sweater',
  'jumper',
  'pants',
  'trousers',
  'jeans',
  'shorts',
  'dress',
  'skirt',
  'shoes',
  'sneakers',
  'trainers',
  'boots',
  'hat',
  'cap',
  'bag',
  'backpack',
  'socks',
  'gloves',
  'watch',
  'phone',
  'laptop',
  'tablet',
  'headphones',
  'earbuds',
  'speaker',
  'monitor',
  'keyboard',
  'mouse',
  'camera',
  'console',
  'controller',
  'tv',
  'mens',
  'womens',
  'men',
  'women',
  'unisex',
  'kids',
  'size',
  'color',
  'colour',
]);

function stem(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('es') && !token.endsWith('ses')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

function weightOf(token: string): number {
  if (GENERIC_TERMS.has(token)) return 0.35;
  if (/\d/.test(token)) return 2.2; // model codes / numbers pin the product
  if (token.length <= 4) return 1.6;
  return 1;
}

export interface RelevanceScore {
  score: number;
  missing: string[];
}

export function scoreRelevance(
  query: string | undefined,
  title: string | undefined,
  brand?: string,
): RelevanceScore {
  const queryTokens = titleTokens(query);
  if (!queryTokens.length) return { score: 1, missing: [] };

  const haystack = new Set([...titleTokens(title), ...titleTokens(brand || '')].map(stem));

  let matched = 0;
  let total = 0;
  const missing: string[] = [];

  for (const token of queryTokens) {
    const weight = weightOf(token);
    total += weight;
    const stemmed = stem(token);
    const hit =
      haystack.has(stemmed) ||
      [...haystack].some((h) => h.includes(stemmed) || stemmed.includes(h));
    if (hit) matched += weight;
    else missing.push(token);
  }

  const coverage = total ? matched / total : 1;

  const queryBrand = extractBrand(query);
  const penalty =
    queryBrand &&
    normalizeText(title).length > 0 &&
    !normalizeText(`${title} ${brand || ''}`).includes(queryBrand)
      ? 0.55
      : 1;

  return { score: Number((coverage * penalty).toFixed(3)), missing };
}

export const RELEVANCE_FLOOR = 0.5;
