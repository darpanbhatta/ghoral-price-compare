// Keep product-engine routing pure and covered by tests. A null fashion
// category is meaningful: it must not silently turn a laptop or moisturizer
// into apparel just because downstream enrichment has an apparel default.
import type { FashionCategory } from './types';

export interface RoutingInput {
  title?: string;
  category?: string;
  fashionCategory?: FashionCategory | null;
}

export function shouldUseGoogleShopping({
  title,
  category,
  fashionCategory,
}: RoutingInput = {}): boolean {
  const text = String(title || '');
  const titleLooksLikeFootwear =
    /\b(?:cleats?|soccer\s+(?:cleats?|boots?)|football\s+boots?|sneakers?|shoes?|trainers?|mercurial|superfly|phantom|tiempo|predator|f50|copa)\b/i.test(
      text,
    );
  return Boolean(fashionCategory) || category === 'clothing' || titleLooksLikeFootwear;
}
