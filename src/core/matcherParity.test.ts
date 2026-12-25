import { expect, test } from 'vitest';
import { classifyOfferMatch } from './resolve';
import corpus from './matcher-corpus.json' with { type: 'json' };
import type { Offer, ProductAttributes } from './types';

interface CorpusOffer {
  title: string;
  brand?: string;
  gtin?: string;
  mpn?: string;
  attributes?: ProductAttributes;
}

interface CorpusCase {
  name: string;
  target: CorpusOffer;
  candidate: CorpusOffer;
  disposition: 'exact' | 'reject' | 'similar';
}

function offer(o: CorpusOffer): Offer {
  return {
    sourceOfferId: o.title,
    title: o.title,
    url: 'https://example.test/product',
    brand: o.brand,
    gtin: o.gtin,
    mpn: o.mpn,
    attributes: o.attributes,
    priceCents: 100,
    currency: 'USD',
    condition: 'new',
    inStock: true,
    seller: { slug: 'test', name: 'Test', domain: 'test.example' },
  };
}

// Product-identity parity corpus: the matcher must reach the listed disposition
// (exact / reject / similar) for every case, so a regression in identity
// matching surfaces here as a failing case rather than a silent field-only bug.
for (const c of (corpus as { cases: CorpusCase[] }).cases) {
  test(`[extension] ${c.name}`, () => {
    const got = classifyOfferMatch(offer(c.target), offer(c.candidate)).disposition;
    if (c.disposition === 'similar') {
      // "similar" means the matcher must not reject outright; exact is fine too.
      expect(got).not.toBe('reject');
    } else {
      expect(got).toBe(c.disposition);
    }
  });
}
