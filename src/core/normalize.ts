import type { ProductAttributes } from './types';

/**
 * A value read off a page or a feed. Deliberately not `unknown`: everything
 * that reaches these helpers is a scalar a retailer printed, and typing it that
 * way keeps `String(value)` from silently producing "[object Object]".
 */
export type PageScalar = string | number | boolean | null | undefined;

// Text and identifier normalization. Ported from the backend core so the
// extension ranks items with exactly the same logic the server prototype used —
// just running client-side now. Deterministic and dependency-free.

const NOISE_WORDS = new Set<string>([
  'new',
  'sealed',
  'genuine',
  'authentic',
  'official',
  'original',
  'oem',
  'brand',
  'free',
  'shipping',
  'fast',
  'ship',
  'sale',
  'hot',
  'top',
  'premium',
  'with',
  'for',
  'the',
  'and',
  'a',
  'an',
  'in',
  'of',
  'by',
  'model',
  'version',
  'edition',
  'usa',
  'us',
  'warranty',
  'unlocked',
  'factory',
]);

const TRAILING_JUNK = /\s*[-–—|,(]\s*(free|fast|same[- ]day|next[- ]day|\d+[- ]day)\b.*$/i;

// Retailers freely alternate short soleplate codes and full names. Expand them
// only for a football-footwear title: globally replacing "AG" would turn the
// apparel brand "AG Jeans" into "artificial ground jeans".
const SURFACE_ACRONYMS: Record<string, string> = {
  fg: 'firm ground',
  ag: 'artificial ground',
  sg: 'soft ground',
  mg: 'multi ground',
  tf: 'turf',
  ic: 'indoor court',
};
const FOOTBALL_FOOTWEAR_RE =
  /\b(?:cleats?|football\s+boots?|soccer\s+(?:cleats?|boots?)|firm\s+ground|artificial\s+ground|soft\s+ground|multi[ -]?ground|turf|indoor|mercurial|superfly|phantom|tiempo|predator|f50|copa)\b/i;

export function expandFootwearAcronyms(input: string | null | undefined): string {
  const raw = String(input || '');
  if (!FOOTBALL_FOOTWEAR_RE.test(raw)) return raw;
  return raw.replace(
    /\b(fg|ag|sg|mg|tf|ic)\b/gi,
    (match: string, code: string) => SURFACE_ACRONYMS[code.toLowerCase()] ?? match,
  );
}

export function normalizeText(input?: string | null): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeTitle(title?: string | null): string {
  return normalizeText(expandFootwearAcronyms((title || '').replace(TRAILING_JUNK, '')));
}

export function titleTokens(title?: string | null): string[] {
  return normalizeTitle(title)
    .split(' ')
    .filter((t) => t.length > 1 && !NOISE_WORDS.has(t));
}

// ── Identifiers ──────────────────────────────────────────────────────────────

export function normalizeGtin(raw?: string | number | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(digits.length)) return null;
  const padded = digits.padStart(14, '0');
  return isValidGtinCheckDigit(padded) ? padded : null;
}

function isValidGtinCheckDigit(gtin14: string): boolean {
  const body = gtin14.slice(0, 13);
  const check = Number(gtin14[13]);
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(body[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === check;
}

export function normalizeMpn(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = String(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return cleaned.length >= 4 ? cleaned : null;
}

// ── Brands ───────────────────────────────────────────────────────────────────
// Multi-word entries first so "new balance" wins over "balance", and sub-labels
// resolve to the parent house rather than fragmenting the catalog.

const KNOWN_BRANDS: string[] = [
  // Electronics & home
  'apple',
  'samsung',
  'sony',
  'lg',
  'dell',
  'hp',
  'lenovo',
  'asus',
  'acer',
  'msi',
  'microsoft',
  'google',
  'amazon',
  'anker',
  'bose',
  'jbl',
  'sonos',
  'sennheiser',
  'logitech',
  'razer',
  'corsair',
  'steelseries',
  'hyperx',
  'nintendo',
  'canon',
  'nikon',
  'gopro',
  'dji',
  'garmin',
  'fitbit',
  'dyson',
  'shark',
  'ninja',
  'instant pot',
  'kitchenaid',
  'cuisinart',
  'lego',
  'stanley',
  'yeti',
  'hydro flask',
  'owala',
  'nespresso',
  'keurig',
  'breville',
  'oneplus',
  'xiaomi',
  'motorola',
  'beats',
  'marshall',
  'sandisk',
  'seagate',
  'western digital',
  // Beauty & personal care — multi-word first so "la roche posay" wins over the
  // first-word guess "la", which left the rest of the brand in the title's head
  // and sank the head-match below threshold (the Toleriane no-match bug).
  'la roche posay',
  'the ordinary',
  "paula's choice",
  'mario badescu',
  'drunk elephant',
  'estee lauder',
  "kiehl's",
  'fenty beauty',
  'rare beauty',
  'the inkey list',
  'good molecules',
  'mac cosmetics',
  'first aid beauty',
  'nyx professional makeup',
  'supergoop',
  'cetaphil',
  'neutrogena',
  'aveeno',
  'eucerin',
  'vanicream',
  'panoxyl',
  'differin',
  'burt bees',
  'glossier',
  'colourpop',
  'maybelline',
  'revlon',
  'loreal',
  'olay',
  'dove',
  'nivea',
  'garnier',
  'biore',
  'clinique',
  'tatcha',
  'innisfree',
  'cosrx',
  'anua',
  'cerave',
  'elf',
  'milk makeup',
  'tarte',
  'nyx',
  // Apparel & footwear
  'adidas originals',
  'nike sportswear',
  'the north face',
  'new balance',
  'ralph lauren',
  'polo ralph lauren',
  'tommy hilfiger',
  'calvin klein',
  'under armour',
  'brooks running',
  'on running',
  'fruit of the loom',
  'tory burch',
  'good american',
  'boot barn',
  'nike',
  'adidas',
  'puma',
  'reebok',
  'asics',
  'vans',
  'converse',
  'jordan',
  'mizuno',
  'saucony',
  'altra',
  'hoka',
  'salomon',
  'brooks',
  'skechers',
  'fila',
  'levis',
  'wrangler',
  'lee',
  'gap',
  'uniqlo',
  'zara',
  'mango',
  'cos',
  'patagonia',
  'carhartt',
  'dickies',
  'arcteryx',
  'columbia',
  'timberland',
  'clarks',
  'lululemon',
  'gymshark',
  'alo',
  'vuori',
  'aritzia',
  'everlane',
  'reformation',
  'madewell',
  'jcrew',
  'abercrombie',
  'hollister',
  'american eagle',
  'aerie',
  'pacsun',
  'express',
  'revolve',
  'champion',
  'lacoste',
  'fjallraven',
  'canada goose',
  'moncler',
  'allbirds',
  'rothys',
  'bombas',
  'birkenstock',
  'crocs',
  'hoka',
  'coach',
  'kate spade',
  'michael kors',
  'tory burch',
  'ray-ban',
  'oakley',
  'burton',
  'vans',
  'furla',
  'mulberry',
  'shinola',
  'zumiez',
];

const BRAND_ALIASES: Record<string, string> = {
  'adidas originals': 'adidas',
  'nike sportswear': 'nike',
  'polo ralph lauren': 'ralph lauren',
  'brooks running': 'brooks',
  'american eagle': 'american eagle',
  'the north face': 'north face',
  levi: 'levis',
  "levi's": 'levis',
};

// Words that look like a brand but are articles/prepositions — never a credible
// brand guess ("La Roche Posay" must not degrade to brand "la").
const BRAND_NOISE = new Set<string>([
  'a',
  'an',
  'the',
  'le',
  'la',
  'les',
  'el',
  'los',
  'las',
  'un',
  'una',
  'de',
  'der',
  'die',
  'das',
  'von',
  'van',
]);

function canonicalBrand(brand: string): string {
  return BRAND_ALIASES[brand] ?? brand;
}

// A brand is credible only when it matches the known-brand list. Heuristic
// first-word brands ("32oz", "hydro", "backcountry") are not — requiring them
// to agree would silently split one product into a dozen near-identical groups.
export function knownBrandOf(brand?: string | null): string | undefined {
  if (!brand) return undefined;
  const b = String(brand).toLowerCase().trim();
  if (KNOWN_BRANDS.includes(b)) return canonicalBrand(b);
  const compact = b.replace(/[^a-z0-9]/g, '');
  if (compact.length > 1) {
    const hit = KNOWN_BRANDS.filter(
      (k) => k.includes(' ') && k.replace(/\s+/g, '') === compact,
    ).sort((a, b2) => b2.length - a.length)[0];
    if (hit) return canonicalBrand(hit);
  }
  return undefined;
}

// Finds a known multi-word brand anywhere in the title, tolerant of the
// no-space form sellers use ("hydroflask" matches "hydro flask").
export function knownBrandFromTitle(title?: string | null): string | undefined {
  const compact = normalizeTitle(title || '').replace(/[^a-z0-9]/g, '');
  if (!compact || compact.length < 3) return undefined;
  const hit = KNOWN_BRANDS.filter(
    (b) => b.includes(' ') && compact.includes(b.replace(/\s+/g, '')),
  ).sort((a, b) => b.length - a.length)[0];
  return hit ? canonicalBrand(hit) : undefined;
}

export function extractBrand(title?: string | null, declared?: string | null): string | undefined {
  if (declared?.trim()) {
    const normalized = normalizeText(declared);
    const inTitle = KNOWN_BRANDS.find((b) => normalizeTitle(title).includes(b));
    return canonicalBrand(inTitle && normalized.includes(inTitle) ? inTitle : normalized);
  }
  const t = normalizeTitle(title);
  const hit = KNOWN_BRANDS.find((b) => t.startsWith(b + ' ') || t.includes(' ' + b + ' '));
  if (hit) return canonicalBrand(hit);
  const compactHit = knownBrandFromTitle(title);
  if (compactHit) return compactHit;
  const first = (t.split(' ')[0] || '').trim();
  if (first.length > 1 && !BRAND_NOISE.has(first)) return first;
  return undefined;
}

export function extractModelTokens(title?: string | null): string[] {
  const text = String(title || '');
  // Marketplace clothing titles often add a model's height ("180 cm") or a
  // garment size. Those are neither product-model numbers nor a safe identity
  // key, and treating them as one prevents a real store listing from matching.
  // "(?<!-)top" so a shoe cut ("High-Top", "Low-Top", "Mid-Top") is NOT read as
  // the garment "top" — that misclassified a cleat as apparel and dropped its
  // generation number ("Superfly 10"), letting an old model match the new one.
  const apparel =
    /\b(jacket|coat|shirt|tee|t-?shirt|hoodie|sweater|dress|pants|jeans|shorts|skirt|blouse|(?<!-)top|jersey|track)\b/i.test(
      text,
    );
  // Era/decade tokens ("00s", "80s", "2000s") carry a digit but are shared across
  // many models, so they must NOT count as model identity — that let "Grand Court
  // Alpha 00s" match "Campus 00s" on the shared "00s" alone. A genuine era
  // difference is still caught by whole-title overlap.
  return titleTokens(text).filter(
    (t) =>
      !/^(?:19|20)?\d0s$/.test(t) &&
      ((/[a-z]/.test(t) && /\d/.test(t)) || (!apparel && /^\d{2,}$/.test(t) && t.length <= 6)),
  );
}

// ── Variant attributes ───────────────────────────────────────────────────────

const CAPACITY_RE = /\b(\d+(?:\.\d+)?)\s?(tb|gb|mb|oz|ml)\b/i;
const SIZE_RE = /\b(\d{1,2}(?:\.\d)?)\s?(inch|in|"|cm|mm)\b/i;
const COLORS: string[] = [
  'black',
  'white',
  'silver',
  'gold',
  'gray',
  'grey',
  'blue',
  'red',
  'green',
  'pink',
  'purple',
  'yellow',
  'orange',
  'beige',
  'natural',
  'titanium',
  'graphite',
  'midnight',
  'starlight',
  'navy',
  'cream',
  'olive',
  'tan',
  'brown',
  'khaki',
  'indigo',
  'charcoal',
  'maroon',
  'burgundy',
  'camel',
  'taupe',
  'slate',
  'plum',
  'ecru',
  'ivory',
  'sage',
  'moss',
  'rust',
  'mustard',
  'emerald',
  'teal',
  'cobalt',
  'ultramarine',
  'mayfair',
  'linen',
];
// Same word set as backend normalize.ts — see that file's comment for why a
// colorway modifier becomes part of the color token instead of being dropped.
const COLORWAY_MODIFIERS = [
  'washed',
  'worn',
  'faded',
  'vintage',
  'raw',
  'stone',
  'acid',
  'light',
  'dark',
  'medium',
  'deep',
  'pale',
  'soft',
  'bright',
  'classic',
  'true',
  'dusty',
].sort((a, b) => b.length - a.length);
const COLORWAY_RE = new RegExp(
  `\\b(?:${COLORWAY_MODIFIERS.join('|')})\\s+(${COLORS.join('|')})\\b`,
  'i',
);
const APPAREL_SIZES: string[] = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', '2xl', '3xl'];

export function extractAttributes(
  title?: string | null,
  declared?: Record<string, PageScalar> | null,
): ProductAttributes {
  const attrs: ProductAttributes = {};
  const lower = (title || '').toLowerCase();

  const cap = lower.match(CAPACITY_RE);
  if (cap) {
    const unit = cap[2].toLowerCase();
    if (unit === 'gb' || unit === 'tb' || unit === 'mb') {
      const gb =
        unit === 'tb'
          ? Number(cap[1]) * 1024
          : unit === 'mb'
            ? Number(cap[1]) / 1024
            : Number(cap[1]);
      attrs.capacity = `${gb}gb`;
    } else {
      attrs.capacity = `${Number(cap[1])}${unit}`;
    }
  }
  const size = lower.match(SIZE_RE);
  const apparelDimension =
    /\b(jacket|coat|shirt|tee|t-?shirt|hoodie|sweater|dress|pants|jeans|shorts|skirt|blouse|top|jersey|track)\b/.test(
      lower,
    );
  // 180 cm in an apparel title describes a model/body measurement, not a
  // product dimension. Screen and device sizes remain a hard variant.
  if (size && !apparelDimension) attrs.size = `${size[1]}in`;

  const colorMatch = lower.match(COLORWAY_RE);
  if (colorMatch) {
    attrs.color = `${colorMatch[0].split(/\s+/)[0].replace(/\s+/g, '')}${colorMatch[1]}`;
  } else {
    const color = COLORS.find((c) => new RegExp(`\\b${c}\\b`).test(lower));
    if (color) attrs.color = color.replace(/\s+/g, '');
  }

  // Apparel sizing goes in fit_size, which is NOT a variant splitter — a jacket
  // in S and L is one product at one price. Capacity/screen size ARE different
  // products and stay in capacity/size.
  const words = normalizeTitle(title).split(' ');
  const apparel = words.find((w) => APPAREL_SIZES.includes(w));
  if (apparel) attrs.fit_size = apparel;
  const waist = (title || '').match(/\b(\d{2})\s?x\s?(\d{2})\b/);
  if (waist) attrs.fit_size = `${waist[1]}x${waist[2]}`;

  for (const [k, v] of Object.entries(declared || {})) {
    const key = normalizeText(k).replace(/\s+/g, '_');
    if (v && String(v).trim()) attrs[key] = normalizeText(String(v));
  }
  return attrs;
}

export interface MatchKeyInput {
  brand?: string;
  modelTokens: string[];
  attributes: ProductAttributes;
  fallbackTitle?: string;
}

export function buildMatchKey({
  brand,
  modelTokens,
  attributes,
  fallbackTitle,
}: MatchKeyInput): string {
  const variant = ['capacity', 'size', 'color']
    .map((k) => (attributes[k] ? `${k}:${attributes[k]}` : ''))
    .filter(Boolean)
    .join(',');

  if (brand && modelTokens.length) {
    return `${brand}|${[...modelTokens].sort().join('-')}|${variant}`;
  }
  const salient = titleTokens(fallbackTitle).slice(0, 6).sort().join('-');
  return `${brand || 'unknown'}|${salient}|${variant}`;
}

// ── Multi-item listings (ported from FaashionApp) ────────────────────────────

const MULTIPACK_RE = new RegExp(
  [
    '\\b\\d+\\s*[-–]?\\s*(pack|pk|pcs|pc|piece|pieces|count|ct|pair|pairs)\\b',
    '\\b(pack|set|bundle|lot)\\s+of\\s+\\w+',
    '\\b(two|three|four|five|six|seven|eight|ten|dozen)[-\\s]?(pack|piece|pc|set)\\b',
    '\\b(multipack|multi-pack|variety\\s+pack|value\\s+pack|assorted)\\b',
    '\\b(co-?ord|matching\\s+set|outfit\\s+set|tracksuit\\s+set|\\d+\\s*piece\\s+set)\\b',
    // Gift/kit sets: "Skin Care Set for Dry Skin", "Starter Kit", "Gift Set".
    // A bundle costs more than the single item and must not be compared to it.
    '\\b(gift\\s+set|starter\\s+kit|care\\s+set|travel\\s+kit|duo\\s+set|trio)\\b',
    '\\bbundle\\b',
    '\\b\\d+\\s*(shirts|tees|t-shirts|socks|briefs|boxers|tanks|tops|bras|underwear)\\b',
  ].join('|'),
  'i',
);

export function isSingleItem(title: unknown): boolean {
  return typeof title === 'string' && title.length > 0 && !MULTIPACK_RE.test(title);
}

// ── Similarity ───────────────────────────────────────────────────────────────

// Overlap coefficient: intersection / smaller set. Right metric when two
// listings for the same product have very different title lengths.
export function containment(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  return inter / Math.min(setA.size, setB.size);
}

// Accessories share a product's brand and model, so containment matching would
// happily merge "Case for Sony WH-1000XM5" into the headphones and show $19 as
// the best price. Only treat a listing as an accessory when the product being
// compared isn't one itself.
// Precise on purpose. A loose word list ("skin", "cover", "protector") looked
// reasonable and then quietly deleted most of a skincare comparison: "Sensitive
// Skin" and "Oil Free Face Wash" tripped it, so 6 of 8 real La Roche-Posay
// products were thrown away as "accessories". An accessory is identified by a
// noun that is unambiguously an add-on, or by an explicit "<thing> for <product>"
// / "compatible with" construction — never by a bare adjective.
const ACCESSORY_RE = new RegExp(
  [
    // "Case for …", "Cover for …", "Stand compatible with …"
    '\\b(case|cover|sleeve|skin|holder|mount|stand|strap|band|bag|pouch|dock)\\s+(for|compatible)\\b',
    '\\bcompatible with\\b',
    // Unambiguous accessory nouns
    '\\b(screen protector|tempered glass|ear ?pads?|ear ?tips?|eartips|earbud tips)\\b',
    '\\b(charging (cable|dock|stand|pad)|power adapter|wall charger|car charger)\\b',
    '\\b(replacement (band|strap|filter|pads?|tips?|cable|screen|battery))\\b',
    '\\b(carrying case|hard case|phone case|lens cap|camera bag)\\b',
    // Footwear / apparel accessories — a lace set or cleat bag is not a seller of
    // the boot it fits. Kept as specific multi-word terms so real products
    // ("laceless cleats", "lace-up boots", "sock boot", "bucket hat") are safe.
    '\\b(shoe\\s*laces?|boot\\s*laces?|replacement\\s*laces?|lace\\s*set|extra\\s*laces?)\\b',
    '\\b(insoles?|shoe\\s*trees?|boot\\s*trees?|shoe\\s*horn|cleat\\s*(bag|covers?))\\b',
    '\\b(cleaning\\s*(brush|kit|solution|wipes?)|(shoe|boot|sneaker|cleat)\\s*(cleaner|cleaning|brush)|water\\s*repellent\\s*spray)\\b',
    '\\b(iron[- ]on\\s*patch|jersey\\s*(patch|name\\s*set|number\\s*set)|team\\s*patch|hat\\s*(pin|clip)|keychain|key\\s*chain|lanyard)\\b',
  ].join('|'),
  'i',
);

export function isAccessoryFor(
  candidateTitle?: string | null,
  sourceTitle?: string | null,
): boolean {
  if (ACCESSORY_RE.test(sourceTitle || '')) return false;
  return ACCESSORY_RE.test(candidateTitle || '');
}

// Schema.org availability strings come in several shapes:
//   "InStock" | "https://schema.org/InStock" | "In Stock" | "in-stock"
// Compare the compacted form so spaced text ("out of stock") and the URL form
// both resolve. Uncommon states meaning "not buyable now" (preorder, backorder,
// discontinued, reserved) count as out of stock rather than silently in-stock.
const AVAILABILITY_OUT_RE =
  /\b(out\s*of\s*stock|sold\s*out|outofstock|discontinued|reserved|back\s*order|backorder|pre\s*order|preorder|awaiting|unavailable|not\s*in\s*stock)\b/i;
const AVAILABILITY_IN_RE =
  /\b(instock|in_stock|in-stock|available|in\s+stock|in\s+warehouse|in\s+store)\b/i;
export function availabilityInStock(raw: PageScalar): boolean | null {
  if (raw == null) return null;
  const text = String(raw).replace(/\s+/g, ' ').trim();
  if (AVAILABILITY_OUT_RE.test(text)) return false;
  if (AVAILABILITY_IN_RE.test(text)) return true;
  return null;
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  return inter / (setA.size + setB.size - inter);
}

// FNV-1a, stable hex id. Not cryptographic — just a stable key.
export function hashId(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
