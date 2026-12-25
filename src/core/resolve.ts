// Item resolution — deciding when two listings are the same purchasable thing.
// The load-bearing wall of the whole product: merge too eagerly and you show a
// knockoff or the wrong-capacity model as a "deal"; merge too timidly and it's
// just a list of links. Four tiers, each with an honest confidence; anything
// under the floor is presented as "similar", never folded into the comparison.

import {
  normalizeGtin,
  normalizeMpn,
  extractBrand,
  extractModelTokens,
  extractAttributes,
  buildMatchKey,
  titleTokens,
  containment,
  isAccessoryFor,
  isSingleItem,
  hashId,
} from './normalize';
import {
  extractProductIdentity,
  productIdentityConflict as categoryIdentityConflict,
  productIdentityMissing as categoryIdentityMissing,
} from './productIdentity';
import type { ProductIdentity } from './productIdentity';
import type { GroupItem, MatchTier, Offer, ProductAttributes } from './types';

/** Everything scorePair is allowed to reason about, derived once per offer. */
interface Fingerprint {
  gtin: string | null;
  mpn: string | null;
  brand: string | undefined;
  modelTokens: string[];
  attributes: ProductAttributes;
  identity: ProductIdentity;
  title: string;
  tokens: string[];
  matchKey: string;
}

/** Why two listings were judged the same product, and how sure we are. */
interface PairMatch {
  tier: MatchTier | 'brand_model' | 'team_apparel';
  /** Which fuzzy sub-strategy fired. Diagnostics only. */
  kind?: 'whole' | 'head' | 'fashion';
  confidence: number;
}

/** An offer that survived matching, with the verdict attached. */
export interface ResolvedMember {
  offer: Offer;
  confidence: number;
  tier: string;
}

export interface TargetResolution {
  matchKey: string;
  item: GroupItem;
  members: ResolvedMember[];
  /** Below the exact threshold — diagnostics only, never priced. */
  similar: ResolvedMember[];
}

function fingerprint(offer: Offer & { model?: string }): Fingerprint {
  const brand = extractBrand(offer.title, offer.brand);
  const declaredModel = offer.model ? extractModelTokens(offer.model) : [];
  const modelTokens = declaredModel.length ? declaredModel : extractModelTokens(offer.title);
  // Keep strict identity title/attribute based. A long PDP description can
  // disclose collection or fit words absent from a short retailer listing and
  // would otherwise turn a valid exact match into an asymmetric rejection.
  const identity = extractProductIdentity({ title: offer.title, attributes: offer.attributes });
  const attributes = { ...extractAttributes(offer.title, offer.attributes), ...identity.fields };
  return {
    gtin: normalizeGtin(offer.gtin),
    mpn: normalizeMpn(offer.mpn),
    brand,
    modelTokens,
    attributes,
    identity,
    title: offer.title,
    tokens: titleTokens(offer.title),
    matchKey: buildMatchKey({ brand, modelTokens, attributes, fallbackTitle: offer.title }),
  };
}

function scorePair(a: Fingerprint, b: Fingerprint): PairMatch | null {
  // Category identity is evaluated before title similarity, sharing the exact
  // rules the backend uses (core/productIdentity.ts). Explicitly different
  // jersey editions, cleat tiers/surfaces/closures, garment constructions, hat
  // models, or sock pack counts are different purchasable products.
  if (categoryIdentityConflict(a.identity, b.identity)) return null;
  // Sports identity is a hard guard, including identifier matches. A retailer
  // can reuse or mispublish an SKU; an away, blank, replica, or different-season
  // jersey must never be presented as the exact page product.
  if (sportsIdentityConflict(a, b) || sportsIdentityMissing(a, b)) return null;

  // When both retailers publish the same universal identifier, disagreement is
  // decisive. Do not let a fuzzy title match merge two different barcodes or
  // manufacturer styles. If only one side publishes an identifier, continue
  // with the verified title/brand identity tiers because many retailers omit
  // GTIN/MPN from search responses.
  if (a.gtin && b.gtin && a.gtin !== b.gtin) return null;
  if (a.mpn && b.mpn && a.mpn !== b.mpn) return null;
  // Identifiers are strong evidence, not permission to collapse products that
  // visibly differ in what the shopper receives. Retail feeds occasionally
  // reuse a parent SKU across colors or capacities.
  if (variantConflict(a, b)) return null;

  // Tier 1 — validated GTIN. As close to certainty as retail data gets.
  if (a.gtin && b.gtin && a.gtin === b.gtin) {
    return { tier: 'gtin', confidence: 0.99 };
  }
  // Tier 2 — manufacturer part number + brand agreement.
  if (a.mpn && b.mpn && a.mpn === b.mpn) {
    const brandOk = !a.brand || !b.brand || a.brand === b.brand;
    if (brandOk) return { tier: 'mpn', confidence: 0.95 };
  }
  // A different model GENERATION is a different product even when everything
  // else matches: Mercurial Superfly 10 ≠ 11, Vapor 16 ≠ 15, Air Max 90 ≠ 97.
  // When both titles carry a 2–3 digit model number and they never agree, reject
  // — this is what stops an "old model" from matching the current one. Style
  // codes (alphanumeric) and single digits (Air Force 1) are unaffected.
  if (generationConflict(a, b)) return null;

  // An accessory carries the brand AND model of the thing it fits, so it shares
  // a match key with it ("Case for Sony WH-1000XM5" → sony|1000xm5). That made
  // it merge at tier 3 and post $19 as the best price for $348 headphones.
  // Checked before every title-based tier; identifier tiers above are unaffected
  // because an accessory has its own GTIN/MPN.
  if (isAccessoryFor(a.title, b.title) || isAccessoryFor(b.title, a.title)) return null;

  // A gift set / multipack costs more than the single item and is a different
  // purchase. It shares the brand and product line, so it merged and became the
  // matched "Amazon price" ($34.48 set vs the $24.99 bottle actually on sale).
  if (isSingleItem(a.title) !== isSingleItem(b.title)) return null;

  // "Double Repair Face" vs "…Matte…" vs "…UV SPF 30" are different products
  // under the same brand and line. A variant word on only one side separates
  // them; requiring agreement keeps the plain/SPF/matte versions from folding
  // into one price once the head-match threshold below is relaxed.
  if (variantWordConflict(a, b)) return null;

  // Fashion hard variants: a firm-ground cleat and its turf version (surface),
  // or two carat weights of the same ring, are different products even at the
  // same style/brand — like storage capacity on a phone. These come from the
  // fashion enrichment upstream (offer.attributes.surface / .carat).
  if (hardVariantConflict(a, b)) return null;
  if (fashionVariantConflict(a, b)) return null;
  if (productIdentityConflict(a, b)) return null;

  // With no universal identifier to prove identity, a title-only candidate must
  // state the defining category fields of the page product (a jersey's
  // team/season/kit/tier, a cleat's tier/surface/closure). Same guard the
  // backend applies before its brand/model and fuzzy tiers.
  if (categoryIdentityMissing(a.identity, b.identity)) return null;

  // Official team apparel is frequently relisted on marketplaces with a
  // stripped-down title ("adidas Argentina AFA 2026 Men's Jacket") while the
  // brand uses a collection name ("Argentina Away Anthem Jacket"). The shared
  // team, garment, audience, collection, and colour form a specific identity;
  // require all disclosed signals so a Home/white or women's sibling cannot
  // enter the exact-price comparison.
  if (teamApparelIdentityAgrees(a, b)) return { tier: 'team_apparel', confidence: 0.8 };

  // Marketplace titles often omit the retailer's exact product name. For
  // apparel, a same-brand listing is still an exact candidate when it agrees
  // on the garment type and a load-bearing construction detail such as
  // material or fit (for example, Zara's "100% linen regular fit shirt" and
  // an eBay title with "Zara ... linen ... shirt").
  if (fashionIdentityAgrees(a, b)) return { tier: 'fuzzy', kind: 'fashion', confidence: 0.78 };

  // Sports jerseys and kits are season-specific. A 2026 Argentina shirt and a
  // 2006 throwback can share brand, team, and player words, but they are not
  // interchangeable products. Keep differing four-digit seasons separate.
  const sportsYearA = sportsYear(a.title);
  const sportsYearB = sportsYear(b.title);
  if (sportsYearA && sportsYearB && sportsYearA !== sportsYearB) return null;

  // Sports apparel has several interchangeable-looking siblings: home vs
  // away, player vs blank, and authentic vs replica. Brand/team/player overlap
  // alone is not enough to call those the same jersey. When both listings
  // expose a distinguishing identity word, require agreement before allowing
  // the generic fuzzy tiers below.
  if (sportsIdentityConflict(a, b)) return null;

  // Tier 3 — brand + model tokens + variant attributes agree exactly.
  if (a.matchKey === b.matchKey && a.brand && a.modelTokens.length) {
    return { tier: 'brand_model', confidence: 0.9 };
  }
  // Tier 4 — fuzzy title overlap, only when brand agrees and variants don't clash.
  // Size/capacity deliberately does NOT split: a shopper comparing "the
  // product" wants the 2.5 oz listing next to the 3.38 oz listing — the price
  // difference is the point. Variant words (matte/UV/SPF/tint) and model-tier
  // words still separate genuinely different products.
  // Brands agree on exact match, a prefix of one another, or when either
  // brand's words all appear in the other's title. Stores disagree wildly on
  // how they spell a brand: Amazon publishes no brand at all for many
  // listings, so the heuristic falls back to the first title word ("toleriane"
  // for "Toleriane Double Repair…"), while the source page declares the full
  // house brand ("La Roche-Posay Toleriane…"). Those first-word guesses never
  // literally agree, yet the titles name the same product — gating on exact
  // agreement split one product into one group per store.
  const brandAgrees = Boolean(
    a.brand &&
    b.brand &&
    (a.brand === b.brand ||
      a.brand.startsWith(b.brand + ' ') ||
      b.brand.startsWith(a.brand + ' ') ||
      brandWordsContained(b.brand, a.tokens) ||
      brandWordsContained(a.brand, b.tokens)),
  );
  if (!brandAgrees) return null;

  // Containment, not Jaccard. Retail titles for the SAME product differ hugely
  // in length — Amazon stuffs keywords ("…Face, 2.5oz | Daily moisturizing
  // Sunscreen for face. Oil Free … for Men and Women") while Target writes a
  // short name. Jaccard divides by the union, so the long title's extra words
  // sank the score below threshold and every store became its own group, which
  // is why a product carried by five stores showed only the page you were on.
  // Containment asks the right question: are the shorter title's words present
  // in the longer one?
  //
  // Similarity runs over IDENTITY tokens only — brand and generic category words
  // (shoes, sneakers, casual…) are stripped, so the distinguishing model word
  // decides the match instead of being drowned out. Without this, "Samba OG
  // Shoes" and "Samba Indoor Shoes" share brand+samba+shoes and read as one
  // product; with it they are [samba,og] vs [samba,indoor] → correctly split.
  const overlap = containment(identityTokens(a), identityTokens(b));
  const modelOverlap =
    a.modelTokens.length && b.modelTokens.length ? containment(a.modelTokens, b.modelTokens) : 0;
  const score = modelOverlap > 0 ? 0.5 * overlap + 0.5 * modelOverlap : overlap;
  if (score >= 0.62)
    return { tier: 'fuzzy', kind: 'whole', confidence: Math.min(0.88, 0.5 + score * 0.38) };

  // Head match. A product's identity sits at the FRONT of its title
  // ("Toleriane Double Repair Face …"); everything after is marketing copy that
  // differs per store, which drags whole-title similarity below threshold even
  // for identical products. Compare the leading words with the brand stripped
  // off — stores disagree on whether the brand is in the title at all. The
  // threshold sits above 3-of-5 (0.6) so a sibling product that shares only the
  // brand + line ("Toleriane Double Repair Moisturizing Drops") stays out, while
  // the same product at a different size ("…Face, 2.5oz" vs "…Face, 3.38oz")
  // still merges at 4-of-5.
  // kind 'head' — a listing whose leading identity words agree with the target
  // is that product. The head is the primary discriminator, which is how a long
  // Amazon title ("…Face, 2.5oz | Daily moisturizing Sunscreen…") stopped
  // falling in with "Toleriane Double Repair Moisturizing Drops".
  const headA = identityHead(a);
  const headB = identityHead(b);
  if (headA.length >= 3 && headB.length >= 3) {
    const headScore = containment(headA, headB);
    if (headScore >= 0.65)
      return { tier: 'fuzzy', kind: 'head', confidence: Math.min(0.85, 0.45 + headScore * 0.4) };
  }
  return null;
}

const APPAREL_TYPES = new Set<string>([
  'shirt',
  'tee',
  'tshirt',
  'blouse',
  'polo',
  'top',
  'jacket',
  'coat',
  'dress',
  'skirt',
  'pants',
  'trouser',
  'jeans',
  'shorts',
  'hoodie',
  'sweater',
  'cardigan',
  'blazer',
  'vest',
  'tank',
]);

function fashionIdentityAgrees(a: Fingerprint, b: Fingerprint): boolean {
  if (!a.brand || !b.brand || a.brand !== b.brand) return false;
  const typeA = a.tokens.find((token) => APPAREL_TYPES.has(token));
  const typeB = b.tokens.find((token) => APPAREL_TYPES.has(token));
  if (!typeA || !typeB || typeA !== typeB) return false;
  const material = a.attributes?.material && a.attributes.material === b.attributes?.material;
  const fit = a.attributes?.fit && a.attributes.fit === b.attributes?.fit;
  const color = a.attributes?.color && a.attributes.color === b.attributes?.color;
  return Boolean(material || fit || color);
}

const TEAM_NAMES = new Set<string>([
  'argentina',
  'brazil',
  'france',
  'spain',
  'germany',
  'england',
  'mexico',
  'barcelona',
  'liverpool',
  'arsenal',
  'chelsea',
  'juventus',
  'bayern',
  'psg',
]);
const TEAM_COLLECTIONS = new Set<string>(['originals', 'performance']);

function teamApparelIdentityAgrees(a: Fingerprint, b: Fingerprint): boolean {
  if (!a.brand || a.brand !== b.brand) return false;
  const type = (fp: Fingerprint) => fp.tokens.find((token) => APPAREL_TYPES.has(token));
  if (type(a) !== 'jacket' || type(b) !== 'jacket') return false;
  const team = (fp: Fingerprint) => fp.tokens.find((token) => TEAM_NAMES.has(token));
  if (!team(a) || team(a) !== team(b)) return false;
  const audience = (fp: Fingerprint) =>
    fp.tokens.find((token) =>
      ['men', 'mens', 'women', 'womens', 'kids', 'youth', 'junior'].includes(token),
    );
  const aAudience = audience(a);
  const bAudience = audience(b);
  if (aAudience && bAudience && aAudience.replace('s', '') !== bAudience.replace('s', ''))
    return false;
  const collection = (fp: Fingerprint) => fp.tokens.find((token) => TEAM_COLLECTIONS.has(token));
  if (!collection(a) || collection(a) !== collection(b)) return false;
  return Boolean(a.attributes?.color && a.attributes.color === b.attributes?.color);
}

function fashionVariantConflict(a: Fingerprint, b: Fingerprint): boolean {
  const typeA = a.tokens.find((token) => APPAREL_TYPES.has(token));
  const typeB = b.tokens.find((token) => APPAREL_TYPES.has(token));
  if (!typeA || !typeB || typeA !== typeB) return false;
  return Boolean(
    (a.attributes?.color && b.attributes?.color && a.attributes.color !== b.attributes.color) ||
    (a.attributes?.material &&
      b.attributes?.material &&
      a.attributes.material !== b.attributes.material),
  );
}

// These words distinguish different purchasable product families even when a
// retailer omits the style code. Treat a disclosed conflict as a hard boundary
// instead of hoping fuzzy title overlap will sort it out later.
const PRODUCT_IDENTITY_GROUPS: string[][] = [
  ['trail', 'road'],
  ['low', 'mid', 'high'],
  ['waterproof', 'goretex', 'gore', 'gtx'],
];

const YOUTH_MARKERS: string[] = [
  'kid',
  'kids',
  'youth',
  'junior',
  'juniors',
  'toddler',
  'infant',
  'boys',
  'girls',
];

function audienceOf(fp: Fingerprint): string | undefined {
  if (fp.tokens.some((token) => ['women', 'womens', 'woman', 'female', 'ladies'].includes(token)))
    return 'women';
  if (fp.tokens.some((token) => ['men', 'mens', 'man', 'male'].includes(token))) return 'men';
  if (fp.tokens.some((token) => YOUTH_MARKERS.includes(token))) return 'youth';
  return undefined;
}

function productIdentityConflict(a: Fingerprint, b: Fingerprint): boolean {
  const audienceA = audienceOf(a);
  const audienceB = audienceOf(b);
  if (audienceA && audienceB && audienceA !== audienceB) return true;
  for (const group of PRODUCT_IDENTITY_GROUPS) {
    const label = (fp: Fingerprint) => group.find((word) => fp.tokens.includes(word));
    const av = label(a);
    const bv = label(b);
    if (av && bv && av !== bv) return true;
  }
  // Youth/kids sizing is a different purchasable product from the adult default,
  // and adult listings simply omit the word — so this must be asymmetric: a
  // "Kids' Samba OG" marked on one side only never matches an unmarked adult
  // target. (Men's/women's are the adult default and handled by the group above.)
  const markedYouth = (fp: Fingerprint) => fp.tokens.some((token) => YOUTH_MARKERS.includes(token));
  if (markedYouth(a) !== markedYouth(b)) return true;
  // A trail or waterproof sub-model is never an interchangeable price for the
  // base product. Unlike a color adjective, omission is meaningful here: a
  // listing explicitly marked "Trail" must not be folded into a plain road
  // shoe comparison simply because the model line overlaps.
  const markedSubmodel = (fp: Fingerprint) =>
    fp.tokens.some((token) => ['trail', 'waterproof', 'goretex', 'gtx'].includes(token));
  if (markedSubmodel(a) !== markedSubmodel(b)) return true;
  return false;
}

// Generic category nouns that describe WHAT a product is, never WHICH one. They
// pad title-overlap similarity and let a different sub-model read as the same
// product, so they are excluded from the fuzzy/head tiers (not from identifier
// or category-identity tiers, which don't use them).
const CATEGORY_NOISE = new Set<string>([
  'shoe',
  'shoes',
  'sneaker',
  'sneakers',
  'footwear',
  'trainer',
  'trainers',
  'casual',
  'athletic',
  'active',
  'lifestyle',
  // Audience words describe WHO, not WHICH model — and they're already gated by
  // category identity / the youth guard. Counting them toward title similarity
  // let "Women's Grand Court Alpha 00s" match a "Women's Campus 00s" target on
  // the shared "women"+"00s" alone. Excluded here so the MODEL word decides.
  'men',
  'mens',
  'women',
  'womens',
  'unisex',
  'kids',
  'youth',
  'boys',
  'girls',
  'junior',
  'juniors',
  'toddler',
  'infant',
  'adult',
  'ladies',
  'male',
  'female',
]);

// Title tokens with brand and generic category words removed — the identity.
function identityTokens(fp: Fingerprint): string[] {
  const brandTokens = new Set(
    String(fp.brand || '')
      .split(' ')
      .filter(Boolean),
  );
  return fp.tokens.filter((t) => !brandTokens.has(t) && !CATEGORY_NOISE.has(t));
}

// The leading content words of a title with the brand and category words removed
// — a product's identity ("toleriane double repair face"), before per-store copy.
function identityHead(fp: Fingerprint, n = 5): string[] {
  return identityTokens(fp).slice(0, n);
}

// True when every word of `brand` (e.g. "la roche posay", or the first-word
// guess "toleriane") is present in the other listing's title tokens. Lets the
// brand gate pass for product-line names that live inside the full brand +
// product title, instead of demanding the two first-word guesses agree.
function brandWordsContained(brand: string | undefined, otherTokens: string[]): boolean {
  const words = String(brand || '')
    .split(' ')
    .filter(Boolean);
  if (!words.length) return false;
  return words.every((w) => otherTokens.includes(w));
}

// Beauty/skincare variant words. Two listings with the same brand and line can
// still be different products — "Double Repair Face" vs "…Matte…" vs "…UV SPF
// 30". A variant word present on only one side means a different item; never
// fold the plain, matte, and SPF versions into one price. Prefix-matched so
// "tinted" and "tint" hit the same marker.
const VARIANT_WORDS = new Set<string>(['matte', 'uv', 'spf', 'tint', 'night']);

function variantWordConflict(a: Fingerprint, b: Fingerprint): boolean {
  const has = (fp: Fingerprint) => {
    for (const t of fp.tokens) for (const w of VARIANT_WORDS) if (t.startsWith(w)) return true;
    return false;
  };
  return has(a) !== has(b);
}

// Fashion attributes that split a product when they disagree. Only fires when
// BOTH sides declare the attribute — an unknown surface never blocks a merge.
const HARD_VARIANT_ATTRS: string[] = ['surface', 'cleat_tier', 'closure', 'carat'];
function hardVariantConflict(a: Fingerprint, b: Fingerprint): boolean {
  for (const key of HARD_VARIANT_ATTRS) {
    const av = a.attributes?.[key];
    const bv = b.attributes?.[key];
    if (av && bv && av !== bv) return true;
  }
  return false;
}

function variantConflict(a: Fingerprint, b: Fingerprint): boolean {
  for (const key of ['capacity', 'size', 'volume', 'color']) {
    const av = a.attributes?.[key];
    const bv = b.attributes?.[key];
    if (av && bv && av !== bv) return true;
  }
  return false;
}

// A model generation number: a standalone 2–3 digit token in the model
// ("Superfly 10", "Vapor 16", "Air Max 90"). Excludes years/eras. When both
// sides carry one and they never agree, they are different-generation products.
function generationOf(fp: Fingerprint): string[] {
  return fp.modelTokens.filter((t) => /^\d{2,3}$/.test(t) && !/^(?:19|20)\d{2}$/.test(t));
}
function generationConflict(a: Fingerprint, b: Fingerprint): boolean {
  const ga = generationOf(a);
  const gb = generationOf(b);
  if (!ga.length || !gb.length) return false;
  return !ga.some((x) => gb.includes(x));
}

function sportsYear(title?: string | null): number | null {
  const text = String(title || '');
  if (!/\b(jersey|kit|soccer|football|basketball|baseball|hockey|world cup)\b/i.test(text))
    return null;
  const year = text.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (year) return Number(year);
  const shortYear = text.match(/\b(2[0-9])\b/)?.[1];
  return shortYear ? 2000 + Number(shortYear) : null;
}

const SPORTS_IDENTITY: string[][] = [
  ['home', 'away', 'third', 'alternate'],
  ['authentic', 'replica', 'fan'],
  ['blank', 'messi', 'player'],
  // DICK'S returns adult, women's, and youth jerseys for the same query. They
  // share team/player/season words but are different purchasable products.
  ['adult', 'women', 'youth', 'kids', 'junior'],
];

function sportsIdentityConflict(a: Fingerprint, b: Fingerprint): boolean {
  const sports = (fp: Fingerprint) =>
    /\b(jersey|kit|soccer|football|basketball|baseball|hockey|world cup)\b/i.test(fp.title);
  if (!sports(a) || !sports(b)) return false;
  for (const group of SPORTS_IDENTITY) {
    const found = (fp: Fingerprint) => group.find((word) => fp.tokens.includes(word));
    const av = found(a);
    const bv = found(b);
    if (av && bv && av !== bv) return true;
  }
  // Adult is often omitted from titles; women's/youth products are not the
  // default adult item and must not become exact matches when the other title
  // is vague.
  const audience = (fp: Fingerprint) =>
    ['women', 'youth', 'kids', 'junior'].find((word) => fp.tokens.includes(word));
  const aa = audience(a);
  const ba = audience(b);
  if ((aa && !ba) || (ba && !aa)) return true;
  return false;
}

function sportsIdentityMissing(a: Fingerprint, b: Fingerprint): boolean {
  const sports = (fp: Fingerprint) =>
    /\b(jersey|kit|soccer|football|basketball|baseball|hockey|world cup)\b/i.test(fp.title);
  if (!sports(a) || !sports(b)) return false;
  const identity = (fp: Fingerprint) =>
    fp.tokens.filter(
      (token) =>
        /^(19|20)\d{2}$/.test(token) ||
        /^2\d$/.test(token) ||
        [
          'messi',
          'ronaldo',
          'mbappe',
          'argentina',
          'brazil',
          'france',
          'spain',
          'germany',
          'england',
          'barcelona',
          'real',
          'united',
          'lakers',
          'yankees',
        ].includes(token),
    );
  const ai = new Set(identity(a));
  const bi = new Set(identity(b));
  if (!ai.size || !bi.size) return false;
  return ![...ai].some((token) => bi.has(token));
}

// A price-comparison row is a stronger claim than a search result: it says the
// shopper can buy the same thing from another seller. Keep the threshold in
// sync with the backend's MATCH_CONFIDENCE_FLOOR default. Lower-confidence
// candidates are useful diagnostics, but must never affect the price ranking.
export const EXACT_MATCH_CONFIDENCE = 0.72;

/**
 * Classify a single candidate against a known target, returning a disposition
 * (exact / reject / similar). Verified against core/matcher-corpus.json
 * (run core/matcherParity.test.mjs).
 */
export interface MatchClassification {
  disposition: 'exact' | 'similar' | 'reject';
  confidence: number;
  tier: string | null;
}

export function classifyOfferMatch(target: Offer, candidate: Offer): MatchClassification {
  const match = scorePair(fingerprint(target), fingerprint(candidate));
  if (!match) return { disposition: 'reject', confidence: 0, tier: null };
  return {
    disposition: match.confidence >= EXACT_MATCH_CONFIDENCE ? 'exact' : 'similar',
    confidence: match.confidence,
    tier: match.tier,
  };
}

/**
 * Resolve candidates against the product page the shopper is actually viewing.
 *
 * This is deliberately not a general clustering pass. General clustering is
 * appropriate for a text search; a page comparison has one known target. By
 * testing every candidate directly against that target, a chain such as
 * target → loosely similar A → loosely similar B can never pull B into the
 * comparison when B does not match the page itself.
 */
export function resolveOffersAgainstTarget(
  targetOffer: Offer,
  candidates: Offer[],
): TargetResolution {
  const anchor = fingerprint(targetOffer);
  const members: ResolvedMember[] = [{ offer: targetOffer, confidence: 1, tier: 'source' }];
  const similar: ResolvedMember[] = [];
  const seen = new Set([`${targetOffer.seller?.slug || ''}|${targetOffer.sourceOfferId || ''}`]);

  for (const offer of candidates) {
    const key = `${offer.seller?.slug || ''}|${offer.sourceOfferId || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const candidate = fingerprint(offer);
    const match = scorePair(anchor, candidate);
    if (!match) continue;

    const resolved = { offer, confidence: match.confidence, tier: match.tier };
    if (match.confidence >= EXACT_MATCH_CONFIDENCE) {
      members.push(resolved);
      // The page often omits identifiers that a retailer search result carries.
      // Adopt verified identifiers only after that result has independently
      // cleared the exact-match threshold, so the target's identity gets
      // stronger without letting an unrelated candidate define it.
      if (!anchor.gtin && candidate.gtin) anchor.gtin = candidate.gtin;
      if (!anchor.mpn && candidate.mpn) anchor.mpn = candidate.mpn;
    } else {
      similar.push(resolved);
    }
  }

  return {
    matchKey: anchor.matchKey,
    item: buildCanonicalItem(anchor, members),
    members,
    similar,
  };
}

function buildCanonicalItem(anchor: Fingerprint, members: ResolvedMember[]): GroupItem {
  const cleanest = [...members].sort((a, b) => a.offer.title.length - b.offer.title.length)[0]
    .offer;
  const withImage = members.find((m) => m.offer.imageUrl)?.offer;
  return {
    id: hashId(anchor.matchKey),
    title: cleanest.title,
    brand: anchor.brand,
    model: anchor.modelTokens.join(' ') || undefined,
    gtin: anchor.gtin || undefined,
    mpn: anchor.mpn || undefined,
    imageUrl: withImage?.imageUrl,
    attributes: anchor.attributes,
  };
}
