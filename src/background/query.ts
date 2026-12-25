// Building the discovery query.
//
// A full product title is a terrible store-search query: "Nike Women's Dri-FIT
// Victory Tennis Dress, Black" returns nothing, where "nike women dress black"
// finds the item. Everything here exists to pick the words that PIN a product
// and drop the ones that merely describe it.

import { normalizeText } from '../core/normalize';
import { extractGarment } from '../core/fashion';
import type { FashionClassification } from '../core/fashion';
import type { DetectedProduct } from '../core/types';

export function inferCategory(title?: string | null): string {
  const t = (title || '').toLowerCase();
  if (
    /\b(moisturizer|cleanser|serum|sunscreen|spf|makeup|foundation|concealer|mascara|lipstick|lip gloss|skincare|skin care|face cream|lotion|shampoo|conditioner|fragrance|perfume|cologne|deodorant)\b/.test(
      t,
    )
  )
    return 'beauty';
  if (
    /\b(shirt|tee|hoodie|jacket|coat|pants|jeans|shorts|dress|skirt|sweater|shoe|shoes|sneaker|sneakers|boot|boots|cleat|cleats|sock|socks|hat|hats|cap|caps|visor|visors)\b/.test(
      t,
    )
  )
    return 'clothing';
  if (
    /\b(laptop|phone|tv|headphone|earbud|monitor|keyboard|mouse|camera|console|gpu|ssd|tablet)\b/.test(
      t,
    )
  )
    return 'tech';
  if (/\b(sofa|chair|desk|table|mattress|rug|lamp|bed|cookware)\b/.test(t)) return 'home';
  return 'general';
}

// Apparel product-type words — the part of a title that tells a store search
// what to return. Order matters: longer/more specific terms first.
const CLOTHING_TYPES: string[] = [
  'sweatshirt',
  'swimsuit',
  'leggings',
  'cardigan',
  'jumpsuit',
  'bodysuit',
  'trench',
  'parka',
  'puffer',
  'blouse',
  'overalls',
  'sneaker',
  'sandal',
  'sweatpants',
  'crop top',
  't-shirt',
  'tshirt',
  'dress',
  'shirt',
  'hoodie',
  'jacket',
  'coat',
  'pants',
  'jeans',
  'shorts',
  'skirt',
  'sweater',
  'jumper',
  'top',
  'shoe',
  'boot',
  'cleat',
  'sock',
  'hat',
  'cap',
  'visor',
  'tank',
  'polo',
  'vest',
  'gloves',
  'scarf',
  'beanie',
  'bra',
  'robe',
  'jersey',
  'kit',
];

function titleHasClothingType(words: string[], item: string): boolean {
  const compact = item.replace('-', '');
  // Shopping titles naturally pluralize "cleat", "shoe", "hat", and "boot".
  // Treat that as the same product type when forming the discovery query.
  return words.includes(compact) || (!compact.endsWith('s') && words.includes(`${compact}s`));
}
export const CLOTHING_COLORS: string[] = [
  'black',
  'white',
  'navy',
  'blue',
  'red',
  'green',
  'pink',
  'grey',
  'gray',
  'beige',
  'cream',
  'tan',
  'brown',
  'olive',
  'khaki',
  'purple',
  'yellow',
  'orange',
  'charcoal',
  'camel',
  'burgundy',
  'multicolor',
  'striped',
  'plaid',
  'camouflage',
];
function audienceKeyword(words: string[]): string | null {
  if (words.some((word) => ['women', 'womens', 'woman', 'female', 'ladies'].includes(word)))
    return 'women';
  if (words.some((word) => ['men', 'mens', 'man', 'male'].includes(word))) return 'men';
  if (
    words.some((word) =>
      ['kids', 'kid', 'youth', 'junior', 'boys', 'girls', 'toddler', 'infant'].includes(word),
    )
  )
    return 'youth';
  return null;
}
const QUERY_NOISE = new Set<string>([
  'size',
  'cm',
  'inch',
  'inches',
  'fit',
  'comfortable',
  'official',
  'new',
  'mens',
  'men',
  'womens',
  'women',
  'kids',
  'adult',
  'black',
  'white',
  'blue',
  'red',
  'green',
  'grey',
  'gray',
  'navy',
  'beige',
  'brown',
  'tan',
  'jacket',
  'coat',
  'shirt',
  'tee',
  'tshirt',
  'hoodie',
  'sweater',
  'dress',
  'pants',
  'jeans',
  'shorts',
  'skirt',
  'blouse',
  'top',
  'jersey',
  'kit',
]);
const TEAM_QUERY_WORDS = new Set<string>([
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
  'messi',
  'ronaldo',
  'mbappe',
]);

// Descriptor words that pad a title without pinning the product. Once we have
// the brand + model, the first of these ends the query — "Sony WH-1000XM5" beats
// "Sony WH-1000XM5 Wireless Noise Cancelling Headphones" (30 sellers vs 1).
const GENERIC_TAIL = new Set<string>([
  'wireless',
  'wired',
  'noise',
  'cancelling',
  'canceling',
  'bluetooth',
  'headphones',
  'headphone',
  'earbuds',
  'earbud',
  'earphones',
  'speaker',
  'over-ear',
  'on-ear',
  'gaming',
  'portable',
  'rechargeable',
  'smart',
  'with',
  'for',
  'and',
  'the',
  'new',
  'sealed',
  'genuine',
  'official',
  'generation',
  'gen',
  'model',
  'edition',
  'version',
]);

// Search query for a store's own search box / the merchant index. Apparel gets
// pinning words (brand + type + color + gender). Everything else gets brand +
// model, trimmed before the descriptive tail — a full retail title matches far
// fewer listings on Google Shopping than the brand+model a shopper would type.
export function buildSearchQuery(
  product: DetectedProduct & { garment?: string | null },
  category: string,
  fashion: FashionClassification,
): string {
  const title = String(product.title || '').trim();
  const brand = String(product.brand || '').trim();

  // A comparison starts from a known product page. Build a compact identity
  // phrase from its title—not an exact string (retailers rename products), and
  // not a vague category query. For example, the marketplace title
  // "adidas Originals Argentina AFA 2026 Men's Jacket … Black" becomes
  // "adidas argentina originals jacket black". Returned listings still have
  // to pass the strict target matcher below; keywords only broaden discovery.
  const cleanTitle = title.replace(/\s+/g, ' ').trim();
  // Footwear and accessories have model names whose decisive words are often
  // farther into the title: "F50 Hyperfast Elite Firm Ground", "Samba OG",
  // "Trefoil Classic". Reducing those to just the first two words makes
  // Shopping return sibling League/Pro/Club products instead of the item on
  // the page. Keep the compact, size-free identity phrase intact for them.
  if (cleanTitle && ['cleats', 'shoes', 'accessories'].includes(fashion.category ?? '')) {
    const words = normalizeText(cleanTitle).split(' ').filter(Boolean);
    const brandWords = new Set(normalizeText(brand).split(' ').filter(Boolean));
    const audience = audienceKeyword(words);
    const identity = words.filter(
      (word) => !brandWords.has(word) && !QUERY_NOISE.has(word) && !/^\d{1,2}$/.test(word),
    );
    return [...new Set([brand, audience, ...identity].filter(Boolean))].join(' ').slice(0, 120);
  }
  if (cleanTitle && category === 'clothing') {
    const words = normalizeText(cleanTitle).split(' ').filter(Boolean);
    const brandWords = new Set(normalizeText(brand).split(' ').filter(Boolean));
    // A collection name alone is shared by jacket, pants, and shorts. Preserve
    // the canonical PDP garment (which can come from the URL) in the query.
    const type =
      product.garment ||
      extractGarment([cleanTitle, product.url].filter(Boolean).join(' ')) ||
      CLOTHING_TYPES.find((item) => titleHasClothingType(words, item)) ||
      null;
    const color = CLOTHING_COLORS.find((item) => words.includes(item)) || null;
    const team = words.find((word) => TEAM_QUERY_WORDS.has(word)) || null;
    const audience = audienceKeyword(words);
    const identity = words
      .filter(
        (word) =>
          word.length > 1 &&
          !brandWords.has(word) &&
          !QUERY_NOISE.has(word) &&
          // A year can distinguish sportswear generations; a size cannot.
          (!/^\d+$/.test(word) || /^(?:19|20)\d{2}$/.test(word)) &&
          word !== team,
      )
      .slice(0, 4);
    const parts = [brand, audience, team, ...identity, type, color].filter(Boolean);
    return [...new Set(parts.map((part) => String(part).trim()))].join(' ').slice(0, 100);
  }
  if (cleanTitle) {
    const titleHasBrand = brand && normalizeText(cleanTitle).includes(normalizeText(brand));
    return `${titleHasBrand ? '' : `${brand} `}${cleanTitle}`.trim().slice(0, 140);
  }

  // Only apparel uses the garment-pinning path. Beauty used to go through it
  // too, which turned "La Roche-Posay Toleriane Double Repair Face … for Men
  // and Women" into the query "La Roche-Posay women" — it matched nothing at
  // any store, so the panel reported no offers for a product Target stocks.
  // Beauty behaves like every other category: brand + product words.
  if (category !== 'clothing') {
    // Drop parenthetical / clause tails ("(2nd generation)", ", Korean Skincare").
    const head = title.replace(/[(,|/].*$/, '').trim();
    const words = head.split(/\s+/).filter(Boolean);
    const kept = [];
    for (const w of words) {
      const clean = w.toLowerCase().replace(/[^a-z0-9]/g, '');
      // Once brand+model are in hand, stop at the first padding word.
      if (kept.length >= 2 && GENERIC_TAIL.has(clean)) break;
      kept.push(w);
      if (kept.length >= 5) break;
    }
    let q = kept.join(' ');
    const brandFirst = brand.split(/\s+/)[0];
    if (brandFirst && !q.toLowerCase().includes(brandFirst.toLowerCase())) q = `${brandFirst} ${q}`;
    return (q || title).slice(0, 70).trim();
  }

  // A product page without a title cannot produce a useful retailer query.
  // This used to fall into an unreachable duplicate apparel branch that
  // referenced CLOTHING_GENDERS, a constant that does not exist.
  return brand;
}
