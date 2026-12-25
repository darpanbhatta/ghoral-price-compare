// The fashion brain. Turns a raw retail title/description/breadcrumbs into a
// structured fashion product: what KIND of thing it is (apparel / shoes / cleats
// / jewelry / accessory), who it's for, and the category-specific attributes
// that decide whether two listings are the same product or merely similar.
//
// This is what makes a fashion extension better than a generic one: a soccer
// cleat is not a running shoe is not a dress, and each has its own notion of
// "same product" (a firm-ground cleat and its turf version are different items,
// exactly like phone storage). Nothing here calls a network or an AI — it's the
// deterministic layer the (optional) AI enrichment sits on top of later.

import { normalizeText } from './normalize';
import type { Audience, FashionCategory, ProductAttributes } from './types';

// ── Category taxonomy ────────────────────────────────────────────────────────

export const CATEGORIES: FashionCategory[] = [
  'apparel',
  'shoes',
  'cleats',
  'jewelry',
  'accessories',
];

interface CategoryRule {
  category: FashionCategory;
  subcats: Record<string, string[]>;
  any: string[];
}

// Order matters: cleats before shoes (a cleat is a shoe but needs its own
// schema), jewelry before accessories. First hit wins.
const CATEGORY_RULES: CategoryRule[] = [
  {
    category: 'cleats',
    subcats: {
      soccer_cleats: [
        'soccer cleat',
        'football boot',
        'firm ground',
        'fg cleat',
        'mercurial',
        'predator',
        'tiempo',
        'phantom',
        'copa',
        'morelia',
        'ultra',
        'future',
      ],
      football_cleats: ['football cleat', 'lineman cleat'],
      baseball_cleats: ['baseball cleat', 'softball cleat', 'metal cleat'],
    },
    any: [
      'cleat',
      'cleats',
      'football boot',
      'soccer boot',
      'firm ground',
      'soft ground',
      'artificial ground',
      'turf shoe',
      'mercurial',
      'superfly',
      'phantom',
      'tiempo',
      'predator',
      'f50',
      'copa',
      ' fg ',
      ' ag ',
      ' sg ',
      ' tf ',
    ],
  },
  {
    category: 'shoes',
    subcats: {
      sneakers: [
        'sneaker',
        'trainer',
        'air force',
        'air max',
        'dunk',
        'jordan',
        'forum',
        'stan smith',
        'gazelle',
        'samba',
        '550',
        '990',
        'court',
      ],
      running: [
        'running shoe',
        'runner',
        'pegasus',
        'gel-',
        'clifton',
        'ghost',
        'nimbus',
        'ultraboost',
        'fresh foam',
        'wave rider',
      ],
      boots: ['boot', 'chelsea boot', 'chukka', 'combat boot', 'hiking boot'],
      sandals: ['sandal', 'slide', 'flip flop', 'birkenstock'],
      dress_shoes: ['oxford', 'loafer', 'derby', 'brogue', 'monk strap'],
    },
    any: [
      'shoe',
      'shoes',
      'sneaker',
      'trainer',
      'footwear',
      'boot',
      'sandal',
      'slide',
      'loafer',
      'heel',
      'pump',
      'moccasin',
      'clog',
      'espadrille',
    ],
  },
  {
    category: 'jewelry',
    subcats: {
      rings: ['ring', 'band', 'engagement ring', 'wedding band'],
      necklaces: ['necklace', 'pendant', 'chain', 'choker'],
      earrings: ['earring', 'stud', 'hoop'],
      bracelets: ['bracelet', 'bangle', 'cuff'],
      watches: ['watch', 'timepiece'],
    },
    any: [
      'ring',
      'necklace',
      'pendant',
      'earring',
      'bracelet',
      'bangle',
      'chain',
      'jewelry',
      'jewellery',
      'watch',
      'brooch',
      'anklet',
      'charm',
    ],
  },
  {
    category: 'accessories',
    subcats: {
      bags: ['bag', 'backpack', 'tote', 'crossbody', 'purse', 'handbag', 'duffel', 'wallet'],
      hats: ['hat', 'cap', 'beanie', 'snapback', 'bucket hat'],
      belts: ['belt'],
      socks: ['sock', 'socks'],
      sunglasses: ['sunglasses', 'shades', 'eyewear'],
      scarves: ['scarf', 'gloves', 'mittens'],
    },
    any: [
      'bag',
      'backpack',
      'tote',
      'wallet',
      'hat',
      'cap',
      'beanie',
      'belt',
      'sock',
      'socks',
      'sunglasses',
      'scarf',
      'gloves',
      'tie',
      'headband',
    ],
  },
  {
    category: 'apparel',
    subcats: {
      tops: ['t-shirt', 'tee', 'shirt', 'polo', 'blouse', 'top', 'tank'],
      hoodies: ['hoodie', 'sweatshirt', 'crewneck', 'pullover'],
      sweaters: ['sweater', 'jumper', 'cardigan', 'knit'],
      jackets: ['jacket', 'blazer', 'windbreaker', 'bomber', 'track jacket', 'anorak'],
      coats: ['coat', 'parka', 'puffer', 'overcoat', 'trench'],
      pants: ['pant', 'pants', 'trouser', 'chino', 'jogger', 'sweatpant', 'legging'],
      jeans: ['jean', 'jeans', 'denim'],
      shorts: ['short', 'shorts'],
      dresses: ['dress', 'gown', 'frock'],
      skirts: ['skirt'],
      activewear: ['legging', 'sports bra', 'tights', 'base layer', 'compression'],
      underwear: ['boxer', 'brief', 'underwear', 'bra', 'lingerie'],
    },
    any: [
      'shirt',
      'tee',
      't-shirt',
      'polo',
      'hoodie',
      'sweatshirt',
      'sweater',
      'cardigan',
      'jacket',
      'blazer',
      'coat',
      'parka',
      'pant',
      'trouser',
      'jean',
      'denim',
      'short',
      'dress',
      'skirt',
      'legging',
      'jersey',
      'top',
      'blouse',
      'jumpsuit',
      'romper',
      'vest',
      'tank',
      'joggers',
      'sweatpant',
      'tracksuit',
      'apparel',
      'clothing',
    ],
  },
];

function hay(parts: (string | null | undefined)[]): string {
  return ' ' + normalizeText(parts.filter(Boolean).join(' ')) + ' ';
}

/**
 * Classify a fashion product. `breadcrumbs` (from the retailer's category trail)
 * is the strongest signal when present — "Beauty > Skin Care" tells us instantly
 * a page is NOT fashion, and "Men > Shoes > Soccer" pins the category.
 */
export interface FashionInput {
  title?: string | null;
  description?: string | null;
  breadcrumbs?: string | null;
  url?: string | null;
  brand?: string | null;
}

export interface FashionClassification {
  category: FashionCategory | null;
  subcategory: string | null;
  gender: Audience | 'unisex';
  isFashion: boolean;
  /** Licensed team / active gear — routed differently from casual apparel. */
  sport: boolean;
}

export function classifyFashion({
  title,
  description,
  breadcrumbs,
  url,
  brand,
}: FashionInput = {}): FashionClassification {
  const crumbText = hay([breadcrumbs, url]);
  const titleText = hay([title, brand]);
  const full = hay([breadcrumbs, title, description, url, brand]);

  let category: FashionCategory | null = null;
  let subcategory: string | null = null;

  for (const rule of CATEGORY_RULES) {
    // Breadcrumb hit is decisive; title hit is strong; description-only is weak.
    const inCrumb = rule.any.some((k) => crumbText.includes(k));
    const inTitle = rule.any.some((k) => titleText.includes(k));
    if (inCrumb || inTitle) {
      category = rule.category;
      for (const [sub, keys] of Object.entries(rule.subcats)) {
        if (keys.some((k) => full.includes(k))) {
          subcategory = sub;
          break;
        }
      }
      break;
    }
  }

  // A true athletic/team product — jersey, kit, retro shirt, signed/player gear —
  // is APPAREL, but it belongs in the sports lane: a Messi jersey is bought at
  // Dick's and Fanatics, not fast-fashion H&M. Detect it so the fan-out prefers
  // athletic + soccer retailers ahead of the casual apparel lane.
  const sport = isSportsProduct(full);

  return {
    category,
    subcategory,
    gender: detectGender(full),
    isFashion: category !== null,
    sport,
  };
}

// // Strong team/active-ware priors: a licensed jersey/kit/merch item, or an
// obvious sports-speaking line (team / match / active). Used to route a jersey to
// athletic-shaped retailers even though it is technically a "shirt".
const SPORT_KIT_RES = [
  /\b(jersey|jerseys)\b/,
  /\b(team kit|away kit|home kit|third kit|replica jersey|match shirt|replica shirt)\b/,
  /\b(autographed|signed|game[- ]worn|player edition|player issue)\b/,
  /\b(jersey)\b.*\b(team|kit|player|legacy|retro|throwback|authentic)\b/,
  /\b(soccer|football|basketball|baseball|hockey|gridiron) (jersey|kit|shirt)\b/,
];

// Licensed team apparel is not limited to jerseys. A national-team track
// jacket ("Argentina Tiro Jacket") needs the same sports-retailer fan-out and
// team-aware query as a jersey; otherwise it degrades to the useless search
// "adidas jacket" and misses the brand's own product page.
const TEAM_APPAREL_RE =
  /\b(argentina|brazil|france|spain|germany|england|mexico|usa|united states|barcelona|real madrid|manchester|liverpool|arsenal|chelsea|inter miami|juventus|ac milan|bayern|psg)\b.*\b(jacket|track|training|anthem|warm[- ]?up|top|pants|shorts)\b|\b(jacket|track|training|anthem|warm[- ]?up|top|pants|shorts)\b.*\b(argentina|brazil|france|spain|germany|england|mexico|usa|united states|barcelona|real madrid|manchester|liverpool|arsenal|chelsea|inter miami|juventus|ac milan|bayern|psg)\b/;

export function isSportsProduct(text?: string | null): boolean {
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  return SPORT_KIT_RES.some((re) => re.test(t)) || TEAM_APPAREL_RE.test(t);
}

type GenderKey = Audience | 'kids';

const GENDER_RULES: [GenderKey, string[]][] = [
  [
    'kids',
    [
      'kids',
      'kid',
      'youth',
      'junior',
      'juniors',
      'boys',
      'girls',
      'toddler',
      'infant',
      'child',
      'children',
      // How US footwear sizing is written on the shelf and in breadcrumbs.
      // "Baby" is deliberately absent: it collides with the colourway "Baby
      // Blue", and Nike's baby sizes are always written "Baby/Toddler" anyway.
      'grade school',
      'pre school',
      'preschool',
      ' jr ',
      ' gs ',
      ' ps ',
      ' td ',
    ],
  ],
  ['women', ['women', 'woman', 'womens', 'ladies', 'female', ' wmns ', " women's "]],
  ['men', ['men', 'man', 'mens', 'male', " men's "]],
];

// Match each gender token as a WHOLE WORD, not a substring. "man"/"men" as bare
// substrings turned "Manchester", "Germany", "Humanrace", "replacement",
// "tournament" and "equipment" into men's items — biasing routing and dropping
// valid same-product sellers at the audience gate. normalizeText collapses
// punctuation to spaces ("Men's" → "men s"), so the token "men" still fires.
const GENDER_MATCHERS: [GenderKey, RegExp[]][] = GENDER_RULES.map(([audience, keys]) => [
  audience,
  keys.map((key) => new RegExp('\\b' + normalizeText(key).replace(/\s+/g, '\\s+') + '\\b')),
]);

// Product-type vocabulary is deliberately smaller than a fashion taxonomy.
// It answers one precise identity question: could this be the same purchasable
// garment? Keep broad apparel families together (trousers/joggers/pants) but
// never promote vague words such as "top" to a hard type. Longest / compound
// expressions come first so a track jacket is not mistaken for a generic
// jacket, and a coordinated set stays distinct from either piece in the set.
const GARMENT_RULES: [string, string[]][] = [
  [
    'set',
    [
      'tracksuit',
      'track suit',
      'matching set',
      'co ord',
      'co-ord',
      'two piece',
      '2 piece',
      'outfit set',
      'set',
    ],
  ],
  [
    'jacket',
    [
      'track jacket',
      'track top',
      'windbreaker',
      'bomber jacket',
      'rain jacket',
      'puffer jacket',
      'jacket',
      'blazer',
    ],
  ],
  ['hoodie', ['hooded sweatshirt', 'zip hoodie', 'hoodie']],
  ['sweatshirt', ['crewneck sweatshirt', 'crew neck sweatshirt', 'sweatshirt', 'pullover']],
  [
    'tee',
    [
      'long sleeve t shirt',
      'long-sleeve t-shirt',
      't shirt',
      't-shirt',
      'tshirt',
      'tee shirt',
      'tee',
      'polo shirt',
      'polo',
      'blouse',
      'shirt',
    ],
  ],
  [
    'pants',
    [
      'track pants',
      'track pant',
      'sweatpants',
      'sweat pants',
      'cargo pants',
      'cargo pant',
      'wide leg pants',
      'wide-leg pants',
      'trousers',
      'trouser',
      'chinos',
      'chino',
      'joggers',
      'jogger',
      'leggings',
      'legging',
      'pants',
      'pant',
    ],
  ],
  ['jeans', ['jeans', 'denim']],
  ['shorts', ['running shorts', 'soccer shorts', 'basketball shorts', 'shorts', 'short']],
  ['dress', ['jumpsuit', 'romper', 'dress', 'gown']],
  ['skirt', ['skirt']],
  ['sweater', ['cardigan', 'sweater', 'jumper', 'knitwear']],
];

/** Returns an explicit audience, or null when the source does not state one. */
export function extractAudience(text?: string | null): Audience | null {
  const t = typeof text === 'string' ? (text.startsWith(' ') ? text : hay([text])) : hay([text]);
  for (const [audience, res] of GENDER_MATCHERS)
    if (res.some((re) => re.test(t))) return audience === 'kids' ? 'youth' : audience;
  return null;
}

/** Canonical apparel type from title, description, and product URL. */
export function extractGarment(text?: string | null): string | null {
  const t = ` ${normalizeText(String(text || '')).replace(/-/g, ' ')} `;
  for (const [garment, terms] of GARMENT_RULES) {
    if (terms.some((term) => t.includes(` ${normalizeText(term)} `))) return garment;
  }
  return null;
}

export function detectGender(text?: string | null): Audience | 'unisex' {
  const audience = extractAudience(text);
  if (audience) return audience;
  return 'unisex';
}

// ── Color normalization ──────────────────────────────────────────────────────
// Retailers spell the same colorway a dozen ways ("Sail/Black", "Off White /
// Core Black", "Sea Salt / Black"). We map to a primary color + a color family
// so cross-retailer matching and "find similar" work on meaning, not spelling.

const COLOR_MAP: Record<string, string[]> = {
  white: [
    'white',
    'sail',
    'off white',
    'off-white',
    'cream',
    'ivory',
    'bone',
    'ecru',
    'chalk',
    'sea salt',
    'triple white',
    'coconut milk',
  ],
  black: ['black', 'core black', 'jet black', 'onyx', 'triple black', 'anthracite', 'obsidian'],
  grey: [
    'grey',
    'gray',
    'charcoal',
    'heather',
    'silver',
    'wolf grey',
    'slate',
    'ash',
    'smoke',
    'graphite',
  ],
  blue: [
    'blue',
    'navy',
    'royal',
    'cobalt',
    'teal',
    'sky',
    'indigo',
    'denim',
    'aqua',
    'turquoise',
    'cyan',
  ],
  red: ['red', 'crimson', 'burgundy', 'maroon', 'wine', 'scarlet', 'cardinal'],
  pink: ['pink', 'rose', 'blush', 'fuchsia', 'magenta', 'salmon', 'coral'],
  green: ['green', 'olive', 'sage', 'mint', 'forest', 'lime', 'khaki', 'emerald', 'hunter'],
  yellow: ['yellow', 'gold', 'mustard', 'lemon', 'amber'],
  orange: ['orange', 'rust', 'terracotta', 'tangerine', 'peach'],
  purple: ['purple', 'violet', 'lavender', 'plum', 'lilac', 'mauve'],
  brown: ['brown', 'tan', 'beige', 'camel', 'chocolate', 'taupe', 'coffee', 'sand', 'wheat', 'gum'],
};
const NEUTRALS = new Set(['white', 'black', 'grey', 'brown']);

export interface NormalizedColor {
  primary: string;
  secondary: string | null;
  family: string;
  all: string[];
}

export function normalizeColor(raw?: string | null): NormalizedColor | null {
  if (!raw) return null;
  const text = normalizeText(String(raw));
  const found: string[] = [];
  for (const [color, terms] of Object.entries(COLOR_MAP)) {
    if (terms.some((t) => new RegExp(`(^| )${t}( |$)`).test(text) || text.includes(t)))
      found.push(color);
  }
  if (!found.length) return null;
  return {
    primary: found[0],
    secondary: found[1] || null,
    family: found.every((c) => NEUTRALS.has(c)) ? 'neutral' : found[0],
    all: found,
  };
}

// ── Fit normalization (apparel) ──────────────────────────────────────────────

const FIT_MAP: Record<string, string[]> = {
  slim: ['slim', 'skinny', 'fitted', 'tailored', 'muscle', 'compression', 'body con', 'bodycon'],
  regular: ['regular', 'classic', 'standard', 'straight'],
  relaxed: ['relaxed', 'loose', 'oversized', 'baggy', 'boyfriend', 'wide', 'roomy', 'boxy'],
};

export function normalizeFit(raw?: string | null): string | null {
  if (!raw) return null;
  const t = normalizeText(String(raw));
  for (const [fit, terms] of Object.entries(FIT_MAP))
    if (terms.some((x) => t.includes(x))) return fit;
  return null;
}

// ── Material ─────────────────────────────────────────────────────────────────

const MATERIALS: string[] = [
  'cotton',
  'organic cotton',
  'polyester',
  'nylon',
  'wool',
  'merino',
  'cashmere',
  'linen',
  'silk',
  'leather',
  'suede',
  'denim',
  'fleece',
  'spandex',
  'elastane',
  'rayon',
  'viscose',
  'modal',
  'canvas',
  'corduroy',
  'velvet',
  'mesh',
  'knit',
  'down',
  'gore-tex',
  'primeknit',
  'flyknit',
  'synthetic',
  'rubber',
];

export function extractMaterial(text?: string | null): string | null {
  const t = normalizeText(String(text || ''));
  const hits = MATERIALS.filter((m) => t.includes(m));
  return hits.length ? hits[0] : null;
}

// ── Cleat surface (a hard variant, like storage capacity) ────────────────────

// Each surface has a full-phrase form and a two-letter soleplate code. The code
// MUST match as a whole token: "league", "flagship", "vintage" and "bag" all
// contain "ag"/"fg", and the old parens-stripped substring test read those as a
// surface and dropped correct-surface sellers (e.g. a "Copa League SG" boot was
// tagged AG). normalizeText has already turned "(FG)" and "FG/AG" into spaced
// tokens by the time we test, so a word boundary is all that's needed.
const SURFACE_MAP: Record<string, { phrases: string[]; code: RegExp }> = {
  fg: { phrases: ['firm ground'], code: /\bfg\b/ },
  // "Artificial Grass" is the commoner retail phrasing; adidas uses it.
  ag: { phrases: ['artificial ground', 'artificial grass'], code: /\bag\b/ },
  sg: { phrases: ['soft ground'], code: /\bsg\b/ },
  mg: { phrases: ['multi ground'], code: /\bmg\b/ },
  tf: { phrases: ['turf'], code: /\btf\b/ },
  ic: { phrases: ['indoor', 'futsal'], code: /\bic\b/ },
};

export function extractSurface(text?: string | null): string | null {
  const t = ' ' + normalizeText(String(text || '')) + ' ';
  for (const [surface, { phrases, code }] of Object.entries(SURFACE_MAP)) {
    if (phrases.some((x) => t.includes(x)) || code.test(t)) return surface;
  }
  return null;
}

// Cleat family, plate, and fastening are product identity — not cosmetics.
// "F50 Elite FG" and "F50 Academy FG" (or a laced and laceless version) are
// distinct purchasable products, even when a retailer's marketing title has a
// large amount of word overlap.
const CLEAT_TIER_MAP: Record<string, string[]> = {
  elite: ['elite'],
  pro: [' pro ', 'professional'],
  academy: ['academy'],
  club: ['club'],
  league: ['league'],
  ultimate: ['ultimate'],
  match: ['match'],
  play: ['play'],
};

export function extractCleatTier(text?: string | null): string | null {
  const t = ' ' + normalizeText(String(text || '')) + ' ';
  return (
    Object.entries(CLEAT_TIER_MAP).find(([, terms]) =>
      terms.some((term) => t.includes(term)),
    )?.[0] || null
  );
}

// A named-athlete boot is a distinct product edition, not decorative copy:
// João Félix's Morelia Alpha 3 must never resolve to the standard Alpha 3.
// Keep this list deliberately signature-edition oriented and use multi-word
// names where possible; that avoids treating an incidental first name in a
// retailer description as a hard product variant.
const ATHLETE_SIGNATURES: [string, string[]][] = [
  ['joao felix', ['joao felix', 'jao felix']],
  ['lionel messi', ['lionel messi', 'messi']],
  ['cristiano ronaldo', ['cristiano ronaldo', 'ronaldo']],
  ['kylian mbappe', ['kylian mbappe', 'mbappe']],
  ['neymar', ['neymar']],
  ['erling haaland', ['erling haaland', 'haaland']],
  ['vinicius junior', ['vinicius junior', 'vinicius jr']],
  ['jude bellingham', ['jude bellingham', 'bellingham']],
  ['lamine yamal', ['lamine yamal', 'yamal']],
  ['mohamed salah', ['mohamed salah', 'mo salah', 'salah']],
  ['son heung min', ['son heung min', 'heung min son']],
  ['alexia putellas', ['alexia putellas', 'putellas']],
  ['trinity rodman', ['trinity rodman', 'rodman']],
];

export function extractSignatureAthlete(text?: string | null): string | null {
  const normalized = ` ${normalizeText(String(text || ''))} `;
  for (const [athlete, aliases] of ATHLETE_SIGNATURES) {
    if (aliases.some((alias) => normalized.includes(` ${normalizeText(alias)} `))) return athlete;
  }
  return null;
}

function extractCleatClosure(text?: string | null): string {
  const t = normalizeText(String(text || ''));
  if (/\blaceless\b|without laces|no laces/.test(t)) return 'laceless';
  // Retailers often omit the word "laced" because it is the standard build.
  // Treat that omission as the conventional laced version so it cannot merge
  // with an explicitly laceless listing.
  return 'laced';
}

// ── Style / model code — the real dedup key for footwear ─────────────────────
// Nike "FQ8451-100", adidas "IG7781", New Balance "M990GL6". Same code = the
// same shoe across every retailer, regardless of how they title it. This is the
// footwear equivalent of a GTIN and the backbone of cross-retailer dedup.

const STYLE_CODE_RES: RegExp[] = [
  /\b([A-Z]{1,3}\d{3,5}-\d{2,3})\b/, // Nike FQ8451-100, DZ5485-612
  /\b([A-Z]{2}\d{4})\b/, // adidas IG7781, HQ2196
  /\b([A-Z]\d{3}[A-Z]{2}\d?)\b/, // New Balance M990GL6
  /\bstyle\s*[:#]?\s*([A-Z0-9-]{5,14})\b/i,
  /\bstyle\s*code\s*[:#]?\s*([A-Z0-9-]{5,14})\b/i,
];

export function extractStyleCode(text?: string | null): string | null {
  const raw = String(text || '');
  for (const re of STYLE_CODE_RES) {
    const m = raw.match(re);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

// ── Full attribute extraction, category-aware ────────────────────────────────

export interface FashionAttributeInput {
  category?: FashionCategory | null;
  title?: string | null;
  description?: string | null;
  declared?: Record<string, string | undefined> | null;
}

export function extractFashionAttributes({
  category,
  title,
  description,
  declared,
}: FashionAttributeInput = {}): ProductAttributes {
  const text = [title, description].filter(Boolean).join(' ');
  const attrs: ProductAttributes = {};

  const color = normalizeColor(declared?.color || title);
  if (color) {
    attrs.color = color.primary;
    attrs.color_family = color.family;
    if (color.secondary) attrs.color_2 = color.secondary;
  }

  const styleCode =
    extractStyleCode(text) || (declared?.sku ? extractStyleCode(declared.sku) : null);
  if (styleCode) attrs.style_code = styleCode;

  if (category === 'apparel') {
    const garment = extractGarment(text);
    if (garment) attrs.garment = garment;
    const audience = extractAudience(text);
    if (audience) attrs.audience = audience;
    const fit = normalizeFit(declared?.fit || text);
    if (fit) attrs.fit = fit;
    const material = extractMaterial(declared?.material || text);
    if (material) attrs.material = material;
  } else if (category === 'shoes') {
    const athlete = extractSignatureAthlete(text);
    if (athlete) attrs.athlete = athlete;
    const material = extractMaterial(declared?.material || text);
    if (material) attrs.upper = material;
  } else if (category === 'cleats') {
    const surface = extractSurface(text);
    if (surface) attrs.surface = surface; // hard variant
    const tier = extractCleatTier(text);
    if (tier) attrs.cleat_tier = tier; // Elite ≠ Academy
    const athlete = extractSignatureAthlete(text);
    if (athlete) attrs.athlete = athlete; // player edition ≠ standard boot
    attrs.closure = extractCleatClosure(text); // laced ≠ laceless
    if (/soccer|football boot/i.test(text)) attrs.sport = 'soccer';
    else if (/baseball|softball/i.test(text)) attrs.sport = 'baseball';
    else if (/football/i.test(text)) attrs.sport = 'football';
    const material = extractMaterial(declared?.material || text);
    if (material) attrs.upper = material;
  } else if (category === 'jewelry') {
    const metal = [
      'gold',
      'silver',
      'platinum',
      'rose gold',
      'white gold',
      'sterling',
      'stainless steel',
      'titanium',
    ].find((m) => normalizeText(text).includes(m));
    if (metal) attrs.metal = metal;
    const stone = [
      'diamond',
      'sapphire',
      'ruby',
      'emerald',
      'pearl',
      'opal',
      'cubic zirconia',
      'moissanite',
    ].find((s) => normalizeText(text).includes(s));
    if (stone) attrs.gemstone = stone;
    const carat = text.match(/([\d.]+)\s*(ct|carat|karat)\b/i);
    if (carat) attrs.carat = carat[1];
  }

  for (const [k, v] of Object.entries(declared || {})) {
    if (v && String(v).trim() && !(k in attrs)) attrs[k] = normalizeText(String(v));
  }
  return attrs;
}

/**
 * The variant keys that make two same-model items DIFFERENT products for
 * fashion. Colorway is a soft variant (shown together, but distinguished);
 * cleat surface is a hard variant (an FG and a TF are not the same product).
 */
export const FASHION_HARD_VARIANTS: string[] = ['surface', 'cleat_tier', 'closure', 'carat'];
export const FASHION_SOFT_VARIANTS: string[] = ['color', 'color_family'];
