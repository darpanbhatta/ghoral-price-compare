// Category-aware product identity: decides jersey / cleat / apparel / hat / sock
// identity so the matcher compares like with like. The rules are pinned by
// core/matcher-corpus.json (run core/matcherParity.test.mjs).
//
// Search titles are discovery data, not a schema, so every field is optional. A
// value that is present and conflicts is decisive; an omitted value lowers
// confidence and can block title-only matches only where the category says that
// field defines the purchasable item.

import { normalizeText } from './normalize';
import { extractAudience, extractGarment } from './fashion';
import type { ProductAttributes } from './types';

/** The category a listing's identity rules are drawn from. */
export type IdentityCategory = 'jersey' | 'cleat' | 'hat' | 'socks' | 'apparel' | 'other';

/**
 * Identity fields are free-form on purpose: search titles are discovery data,
 * not a schema, and each category contributes its own keys (a jersey's `team`,
 * a cleat's `surface`). A key that is present on both sides and disagrees is
 * decisive; a missing key never is, except where HARD_KEYS says otherwise.
 */
export type IdentityFields = Record<string, string | undefined>;

export interface ProductIdentity {
  category: IdentityCategory;
  fields: IdentityFields;
}

const TEAM_ALIASES: Record<string, string[]> = {
  'manchester united': ['man united', 'man utd', 'manchester utd', 'manchester united fc'],
  'real madrid': ['real madrid cf'],
  'paris saint germain': ['psg', 'paris sg'],
  'inter miami': ['inter miami cf'],
  'united states': ['usa', 'usmnt'],
  barcelona: ['fc barcelona', 'barca'],
};

const COMMON_TEAMS: string[] = [
  'argentina',
  'brazil',
  'france',
  'spain',
  'germany',
  'england',
  'mexico',
  'portugal',
  'italy',
  'netherlands',
  'colombia',
  'japan',
  'nigeria',
  'barcelona',
  'real madrid',
  'manchester united',
  'manchester city',
  'liverpool',
  'arsenal',
  'chelsea',
  'tottenham',
  'bayern munich',
  'borussia dortmund',
  'juventus',
  'ac milan',
  'inter milan',
  'paris saint germain',
  'inter miami',
];

const PLAYER_NAMES: string[] = [
  'messi',
  'ronaldo',
  'mbappe',
  'yamal',
  'bellingham',
  'vinicius',
  'haaland',
  'salah',
  'son',
  'kane',
  'de paul',
];

function normalized(input?: string | null): string {
  return ` ${normalizeText(input)} `;
}

function firstMatch(text: string, aliases: Record<string, string[]>): string | undefined {
  for (const [canonical, values] of Object.entries(aliases)) {
    if (values.some((value) => text.includes(` ${normalizeText(value)} `))) return canonical;
  }
  return undefined;
}

function seasonOf(raw: string): string | undefined {
  const full = raw.match(/\b((?:19|20)\d{2})\s*(?:\/|-|–)\s*(\d{2,4})\b/);
  if (full) return `${full[1]}-${full[2].length === 2 ? full[2] : full[2].slice(-2)}`;
  const one = raw.match(/\b((?:19|20)\d{2})\b/);
  return one?.[1];
}

function teamOf(text: string): string | undefined {
  const aliased = firstMatch(text, TEAM_ALIASES);
  if (aliased) return aliased;
  return COMMON_TEAMS.find((team) => text.includes(` ${team} `));
}

function oneOf(text: string, values: [string, string[]][]): string | undefined {
  return values.find(([, terms]) =>
    terms.some((term) => text.includes(` ${normalizeText(term)} `)),
  )?.[0];
}

function audienceFromMetadata(fields: IdentityFields): string | undefined {
  const declared = [fields.audience, fields.gender, fields.gender_category, fields.department]
    .filter(Boolean)
    .join(' ');
  if (!declared) return undefined;
  return oneOf(normalized(declared), [
    ['men', [' men ', ' mens ', ' male ']],
    ['women', [' women ', ' womens ', ' woman ', ' female ', ' ladies ']],
    [
      'youth',
      [' youth ', ' kids ', ' kid ', ' junior ', ' boys ', ' girls ', ' toddler ', ' infant '],
    ],
  ]);
}

function apparelIdentity(text: string, fields: IdentityFields): void {
  const garment =
    extractGarment(text) ||
    oneOf(text, [
      ['full_zip_hoodie', ['full zip hoodie', 'full zip hooded']],
      ['half_zip', ['half zip', '1 2 zip', 'quarter zip', '1 4 zip']],
      ['crewneck', ['crewneck', 'crew neck']],
      ['hoodie', ['hoodie', 'hooded sweatshirt']],
      // Retailers use “track top” and “track jacket” interchangeably for the
      // same zip-up garment. Canonicalize them together before the hard garment
      // guard so an exact store listing is not discarded for wording alone.
      ['track_jacket', ['track top', 'track jacket']],
      ['windbreaker', ['windbreaker', 'wind jacket']],
      ['rain_jacket', ['rain jacket']],
      ['puffer', ['puffer']],
      ['parka', ['parka']],
      ['bomber', ['bomber']],
      ['fleece_jacket', ['fleece jacket']],
      ['jacket', [' jacket ']],
      ['joggers', ['jogger', 'joggers']],
      ['track_pants', ['track pants', 'track pant']],
      ['sweatpants', ['sweatpants', 'sweat pants']],
      ['cargo_pants', ['cargo pants', 'cargo pant']],
      ['jeans', [' jeans ', ' denim ']],
      ['running_shorts', ['running shorts']],
      ['soccer_shorts', ['soccer shorts', 'football shorts']],
      ['basketball_shorts', ['basketball shorts']],
      ['shorts', [' shorts ']],
      ['long_sleeve_tee', ['long sleeve tee', 'long sleeve t shirt']],
      ['tee', [' t shirt ', ' tee ', ' tshirt ']],
      ['polo', [' polo ']],
      ['shirt', [' shirt ']],
    ]);
  if (garment) fields.garment = garment;
  const team = teamOf(text);
  if (team) fields.team = team;
  const fit = oneOf(text, [
    ['slim', [' slim ']],
    ['regular', [' regular ', ' classic fit ']],
    ['relaxed', [' relaxed ', ' oversized ', ' loose fit ']],
  ]);
  if (fit) fields.fit = fit;
  const gender =
    audienceFromMetadata(fields) ||
    extractAudience(text) ||
    oneOf(text, [
      ['men', [' men ', ' mens ', ' male ']],
      ['women', [' women ', ' womens ', ' woman ', ' female ', ' ladies ']],
      [
        'youth',
        [' youth ', ' kids ', ' kid ', ' junior ', ' boys ', ' girls ', ' toddler ', ' infant '],
      ],
    ]);
  if (gender) fields.audience = gender;
}

function cleatIdentity(text: string, fields: IdentityFields): void {
  const tier = oneOf(text, [
    ['elite', [' elite ']],
    ['pro', [' pro ']],
    ['academy', [' academy ']],
    ['club', [' club ']],
    ['league', [' league ']],
    ['ultimate', [' ultimate ']],
    ['match', [' match ']],
    ['play', [' play ']],
  ]);
  if (tier) fields.cleat_tier = tier;

  const surfaceTerms: [string, string[]][] = [
    ['fg', [' firm ground ', ' fg ']],
    ['ag', [' artificial ground ', ' artificial grass ', ' ag ']],
    ['sg', [' soft ground ', ' sg ']],
    ['mg', [' multi ground ', ' mg ']],
    ['tf', [' turf ', ' tf ']],
    ['ic', [' indoor ', ' futsal ', ' ic ']],
  ];
  const surfaces = surfaceTerms
    .filter(([, terms]) => terms.some((term) => text.includes(term)))
    .map(([surface]) => surface);
  if (surfaces.length) fields.surface = surfaces.sort().join('_');

  const cut = oneOf(text, [
    ['low', [' low cut ', ' low ']],
    ['mid', [' mid cut ', ' mid ']],
    ['high', [' high cut ', ' high ']],
  ]);
  if (cut) fields.cut = cut;
  // Laced is the normal construction; labeling that default makes a laceless
  // sibling a hard mismatch even when its competitor never writes "laced".
  fields.closure = text.includes(' laceless ') ? 'laceless' : 'laced';
}

function jerseyIdentity(raw: string, text: string, fields: IdentityFields): void {
  const team = teamOf(text);
  if (team) fields.team = team;
  const season = seasonOf(raw);
  if (season) fields.season = season;
  const kitType = oneOf(text, [
    ['home', [' home ']],
    ['away', [' away ']],
    ['third', [' third ']],
    ['goalkeeper', [' goalkeeper ', ' goalie ']],
    ['pre_match', [' pre match ', ' prematch ']],
    ['training', [' training ']],
    ['anthem', [' anthem ']],
    ['travel', [' travel ']],
  ]);
  if (kitType) fields.kit_type = kitType;
  const tier = oneOf(text, [
    [
      'player',
      [' authentic ', ' player version ', ' player issue ', ' match jersey ', ' match shirt '],
    ],
    ['fan', [' replica ', ' stadium ', ' fan version ']],
  ]);
  if (tier) fields.jersey_tier = tier;
  const audience =
    audienceFromMetadata(fields) ||
    oneOf(text, [
      ['men', [' men ', ' mens ', ' male ']],
      ['women', [' women ', ' womens ', ' woman ', ' female ', ' ladies ']],
      [
        'youth',
        [' youth ', ' kids ', ' kid ', ' junior ', ' boys ', ' girls ', ' toddler ', ' infant '],
      ],
    ]);
  if (audience) fields.audience = audience;
  const player = PLAYER_NAMES.find((name) => text.includes(` ${name} `));
  if (player) fields.player = player;
  const number = raw.match(/(?:#|number\s*)(\d{1,2})\b/i)?.[1];
  if (number) fields.player_number = number;
}

/** Extract the fields that determine whether two fashion listings are one product. */
export interface ProductIdentityInput {
  title?: string | null;
  description?: string | null;
  attributes?: ProductAttributes | null;
}

export function extractProductIdentity(input: ProductIdentityInput): ProductIdentity {
  const raw = [input.title, input.description].filter(Boolean).join(' ');
  const text = normalized(raw);
  const fields = { ...(input.attributes ?? {}) };
  const isJersey = /\b(jersey|kit|match shirt|replica shirt|pre match shirt)\b/i.test(raw);
  const isCleat =
    /\b(cleat|football boot|firm ground|soft ground|artificial ground|\b(?:fg|ag|sg|mg|tf|ic)\b)\b/i.test(
      raw,
    );
  const isHat = /\b(hat|cap|beanie|snapback|trucker|bucket)\b/i.test(raw);
  const isSocks = /\bsocks?\b/i.test(raw);

  if (isJersey) {
    jerseyIdentity(raw, text, fields);
    fields.category = 'jersey';
    return { category: 'jersey', fields };
  }
  if (isCleat) {
    cleatIdentity(text, fields);
    fields.category = 'cleat';
    return { category: 'cleat', fields };
  }
  if (isHat) {
    fields.category = 'hat';
    const hatType = oneOf(text, [
      ['fitted', [' fitted ', ' 59fifty ']],
      ['snapback', [' snapback ', ' 9fifty ']],
      ['trucker', [' trucker ']],
      ['beanie', [' beanie ']],
      ['bucket', [' bucket hat ']],
      ['dad_cap', [' dad cap ']],
      ['cap', [' cap ']],
    ]);
    if (hatType) fields.hat_type = hatType;
    const model = oneOf(text, [
      ['59fifty', [' 59fifty ']],
      ['39thirty', [' 39thirty ']],
      ['9forty', [' 9forty ']],
      ['9fifty', [' 9fifty ']],
    ]);
    if (model) fields.hat_model = model;
    const team = teamOf(text);
    if (team) fields.team = team;
    return { category: 'hat', fields };
  }
  if (isSocks) {
    fields.category = 'socks';
    const type = oneOf(text, [
      ['no_show', [' no show ']],
      ['ankle', [' ankle ']],
      ['crew', [' crew ']],
      ['soccer', [' soccer ']],
      ['compression', [' compression ']],
    ]);
    if (type) fields.sock_type = type;
    const pack =
      raw.match(/\b(\d+)\s*[- ]?(?:pack|pk|pair|pairs|count)\b/i)?.[1] ||
      raw.match(/\b(?:pack|set)\s+of\s+(\d+)\b/i)?.[1];
    if (pack) fields.pack_quantity = pack;
    return { category: 'socks', fields };
  }

  apparelIdentity(text, fields);
  const category = fields.garment ? 'apparel' : 'other';
  fields.category = category;
  return { category, fields };
}

const HARD_KEYS: Record<IdentityCategory, string[]> = {
  jersey: ['team', 'season', 'kit_type', 'jersey_tier', 'audience', 'player', 'player_number'],
  cleat: ['cleat_tier', 'surface', 'cut', 'closure'],
  apparel: ['garment', 'audience', 'team'],
  hat: ['hat_type', 'hat_model', 'team'],
  socks: ['sock_type', 'pack_quantity'],
  other: [],
};

/** Returns a field name when two explicit identity values are incompatible. */
export function productIdentityConflict(a: ProductIdentity, b: ProductIdentity): string | null {
  if (a.category !== b.category && a.category !== 'other' && b.category !== 'other')
    return 'category';
  // A personalized shirt is a different purchasable item from a blank shirt.
  // Do not treat a missing player name as permission to price-match a De Paul
  // or Yamal print against the standard replica product page.
  if (a.category === 'jersey' && b.category === 'jersey') {
    for (const key of ['player', 'player_number']) {
      if (Boolean(a.fields[key]) !== Boolean(b.fields[key])) return key;
    }
    // Authentic / player-version is a distinct, pricier product. It matches only
    // another player version — never a replica or an unspecified listing (which
    // is the standard replica). This is what keeps a personalized "Authentic
    // Amad" jersey out of the plain team-jersey comparison.
    if ((a.fields.jersey_tier === 'player') !== (b.fields.jersey_tier === 'player'))
      return 'jersey_tier';
  }
  const keys = new Set([...HARD_KEYS[a.category], ...HARD_KEYS[b.category]]);
  for (const key of keys) {
    if (!a.fields[key] || !b.fields[key] || a.fields[key] === b.fields[key]) continue;
    // "Jacket" is a less-specific spelling of "track jacket", not evidence
    // against it. The same rule lets a retailer omit "full zip" while still
    // retaining a title that clearly says "hoodie".
    if (
      key === 'garment' &&
      (a.fields[key].includes(b.fields[key]) || b.fields[key].includes(a.fields[key]))
    )
      continue;
    return key;
  }
  return null;
}

/** Required target fields must be stated by a title-only candidate before fuzzy matching. */
export function productIdentityMissing(
  target: ProductIdentity,
  candidate: ProductIdentity,
): string | null {
  // A product-page SKU/GTIN may prove identity later; this guard is only for
  // title/attribute matching, where jerseys and cleats need their key variant.
  const required =
    target.category === 'jersey'
      ? ['team', 'season', 'kit_type', 'jersey_tier', 'player', 'player_number']
      : target.category === 'cleat'
        ? ['cleat_tier', 'surface', 'closure']
        : target.category === 'apparel'
          ? ['team']
          : [];
  for (const key of required) {
    if (target.fields[key] && !candidate.fields[key]) return key;
  }
  return null;
}
