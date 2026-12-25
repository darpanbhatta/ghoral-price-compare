// Which department a product belongs to — men's, women's, or kids'.
//
// This is a HARD variant for apparel and footwear: a kids' boot is not a
// cheaper version of the men's boot, it is a different product. Getting it
// wrong in either direction is expensive, so the answer is assembled from
// several signals in order of how much each one can be trusted.
//
// The reason this needs its own module: retailers disagree about where the
// department lives. Nike puts it in the product TITLE ("Men's Soccer Cleats").
// adidas does not — its title is just "F50 Hyperfast Elite Firm Ground Soccer
// Cleats", and the department is in the breadcrumb trail ("Home / Men /
// Shoes"). Zara, H&M, ASOS, Nordstrom, and Foot Locker are all breadcrumb-first
// too. Reading only the title therefore works on Nike and silently returns
// "unknown" on most of the allowlist, which disables the audience gate exactly
// where it is needed.

import { extractAudience } from './fashion';
import { normalizeText } from './normalize';
import type { Audience } from './types';

export interface AudienceSignals {
  /**
   * A department the page stated outright — JSON-LD `gender` /
   * `audience.suggestedGender`, or a `product:gender` meta tag. Structured data
   * beats anything inferred from prose, so this wins outright.
   */
  declared?: Audience | null;
  /**
   * The retailer's own category trail, e.g. "Home / Men / Shoes". The strongest
   * textual signal by a distance: it is the store telling you which department
   * the shopper navigated into, and it is scoped, so unlike page text it cannot
   * pick up the global navigation's "Men Women Kids".
   */
  breadcrumbs?: string | null;
  /** Product URL. Many stores put the department in the path (`/mens-shoes/`). */
  url?: string | null;
  title?: string | null;
  /** Weakest: marketing copy routinely mentions departments it isn't. */
  description?: string | null;
}

const MEN = /\b(?:men|mens|man|male)\b/;
const WOMEN = /\b(?:women|womens|woman|female|ladies)\b/;
// Mirrors fashion.ts's kids vocabulary. Used only to spot a signal that names
// more than one department; the actual extraction is extractAudience's job, so
// new department words belong in fashion.ts and are picked up by every matcher.
const YOUTH =
  /\b(?:kid|kids|youth|junior|juniors|boy|boys|girl|girls|toddler|infant|child|children|preschool|pre\s?school|grade\s?school|jr|gs|ps|td)\b/;

/**
 * True when one signal names more than one department — "Men / Women", a
 * size-chart blurb covering both. Such a signal proves nothing and is skipped
 * in favour of the next one down.
 *
 * Note `\b` does the heavy lifting: "womens" never matches the men pattern,
 * because there is no word boundary between the "o" and the "m".
 */
function namesMultipleDepartments(text: string): boolean {
  const t = normalizeText(text);
  let seen = 0;
  if (MEN.test(t)) seen += 1;
  if (WOMEN.test(t)) seen += 1;
  if (YOUTH.test(t)) seen += 1;
  return seen > 1;
}

/** An explicit "unisex" is a statement, not an absence — it ends the search. */
function statesUnisex(text: string): boolean {
  return /\bunisex\b/.test(normalizeText(text));
}

/**
 * Resolve the department, or `null` when the page genuinely does not say.
 *
 * `null` is a real answer and must not be confused with "men": every gate
 * downstream only fires when BOTH sides state a department, so an unknown
 * source audience disables the gate rather than filtering by a guess.
 */
export function resolveAudience(signals: AudienceSignals): Audience | null {
  const ordered = [signals.breadcrumbs, signals.url, signals.title, signals.description];

  // A product the store itself calls unisex has no department to match on, and
  // saying so is more informative than any word further down the ladder.
  for (const source of ordered) {
    if (source && statesUnisex(source)) return null;
  }

  if (signals.declared) return signals.declared;

  for (const source of ordered) {
    if (!source || namesMultipleDepartments(source)) continue;
    const found = extractAudience(source);
    if (found) return found;
  }
  return null;
}
