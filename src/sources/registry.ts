// The fashion retailer directory.
//
// Ghoral is fashion-only (apparel, shoes, cleats, jewelry, accessories).
// General/tech/home/beauty retailers were removed: a comparison engine that
// tries to match a moisturizer, a GPU, and a soccer cleat with one set of rules
// can't be good at any of them. Every store here sells things you wear.
//
// What this list is FOR, now that Google Shopping's seller cluster is the only
// comparison engine: identifying the store the shopper is currently on, so the
// panel can name it, mark it as the baseline row, and know whether it is an
// own-label brand. It is no longer a fan-out target list — the direct retailer
// sweep that used it was removed in 3.5.0 (see docs/ARCHITECTURE.md).

/** How a store is categorised within fashion. Descriptive; drives no logic. */
export type FashionType =
  | 'athletic'
  | 'soccer'
  | 'footwear'
  | 'apparel'
  | 'department'
  | 'outdoor'
  | 'jewelry'
  | 'accessories'
  | 'luxury'
  | 'resale'
  | 'general';

export interface Retailer {
  /** Registrable domain, no scheme and no `www.` */
  domain: string;
  name: string;
  fashionType: FashionType;
  /** Coarse product category, used to route a marketplace PDP into a vertical. */
  category: 'clothing' | 'jewelry' | 'general';
  /** A small/DTC store rather than a national chain. Surfaced in the panel. */
  independent?: boolean;
  /** Sells only its own label — see OWN_LABEL below. */
  ownLabel?: boolean;
  /** Hosts third-party sellers, so one domain can carry many distinct offers. */
  marketplace?: boolean;
  /** Publishes per-store availability. Retained for a future in-store feature. */
  localStock?: boolean;
}

export const RETAILERS: Retailer[] = [
  // ── Athletic brands (footwear + activewear) ──
  { domain: 'nike.com', name: 'Nike', fashionType: 'athletic', category: 'clothing' },
  {
    domain: 'adidas.com',
    name: 'adidas',
    fashionType: 'athletic',
    category: 'clothing',
  },
  { domain: 'puma.com', name: 'PUMA', fashionType: 'athletic', category: 'clothing' },
  { domain: 'reebok.com', name: 'Reebok', fashionType: 'athletic', category: 'clothing' },
  { domain: 'newbalance.com', name: 'New Balance', fashionType: 'athletic', category: 'clothing' },
  { domain: 'usa.mizuno.com', name: 'Mizuno', fashionType: 'athletic', category: 'clothing' },
  { domain: 'asics.com', name: 'ASICS', fashionType: 'athletic', category: 'clothing' },
  { domain: 'hoka.com', name: 'HOKA', fashionType: 'athletic', category: 'clothing' },
  {
    domain: 'brooksrunning.com',
    name: 'Brooks Running',
    fashionType: 'athletic',
    category: 'clothing',
  },
  { domain: 'saucony.com', name: 'Saucony', fashionType: 'athletic', category: 'clothing' },
  { domain: 'salomon.com', name: 'Salomon', fashionType: 'athletic', category: 'clothing' },
  { domain: 'lululemon.com', name: 'lululemon', fashionType: 'athletic', category: 'clothing' },
  {
    domain: 'gymshark.com',
    name: 'Gymshark',
    fashionType: 'athletic',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'aloyoga.com',
    name: 'Alo Yoga',
    fashionType: 'athletic',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'vuori.com',
    name: 'Vuori',
    fashionType: 'athletic',
    category: 'clothing',
    independent: true,
  },
  { domain: 'championstore.com', name: 'Champion', fashionType: 'athletic', category: 'clothing' },
  { domain: 'fila.com', name: 'FILA', fashionType: 'athletic', category: 'clothing' },

  // ── Sneakers / footwear specialists ──
  { domain: 'converse.com', name: 'Converse', fashionType: 'footwear', category: 'clothing' },
  { domain: 'vans.com', name: 'Vans', fashionType: 'footwear', category: 'clothing' },
  { domain: 'skechers.com', name: 'Skechers', fashionType: 'footwear', category: 'clothing' },
  { domain: 'crocs.com', name: 'Crocs', fashionType: 'footwear', category: 'clothing' },
  { domain: 'birkenstock.com', name: 'Birkenstock', fashionType: 'footwear', category: 'clothing' },
  { domain: 'drmartens.com', name: 'Dr. Martens', fashionType: 'footwear', category: 'clothing' },
  { domain: 'timberland.com', name: 'Timberland', fashionType: 'footwear', category: 'clothing' },
  {
    domain: 'allbirds.com',
    name: 'Allbirds',
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'rothys.com',
    name: "Rothy's",
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },
  { domain: 'zappos.com', name: 'Zappos', fashionType: 'footwear', category: 'clothing' },
  {
    domain: 'footlocker.com',
    name: 'Foot Locker',
    fashionType: 'footwear',
    category: 'clothing',
  },
  { domain: 'finishline.com', name: 'Finish Line', fashionType: 'footwear', category: 'clothing' },
  { domain: 'jdsports.com', name: 'JD Sports', fashionType: 'footwear', category: 'clothing' },
  {
    domain: 'champssports.com',
    name: 'Champs Sports',
    fashionType: 'footwear',
    category: 'clothing',
  },
  { domain: 'hibbett.com', name: 'Hibbett', fashionType: 'footwear', category: 'clothing' },
  { domain: 'snipesusa.com', name: 'SNIPES', fashionType: 'footwear', category: 'clothing' },
  { domain: 'scheels.com', name: 'Scheels', fashionType: 'athletic', category: 'clothing' },
  { domain: '6pm.com', name: '6pm', fashionType: 'footwear', category: 'clothing' },
  { domain: 'kith.com', name: 'Kith', fashionType: 'footwear', category: 'clothing' },
  { domain: 'feature.com', name: 'Feature', fashionType: 'footwear', category: 'clothing' },
  { domain: 'bdgastore.com', name: 'Bodega', fashionType: 'footwear', category: 'clothing' },
  {
    domain: 'stockx.com',
    name: 'StockX',
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'goat.com',
    name: 'GOAT',
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'flightclub.com',
    name: 'Flight Club',
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'stadiumgoods.com',
    name: 'Stadium Goods',
    fashionType: 'footwear',
    category: 'clothing',
    independent: true,
  },

  // ── Soccer / cleat specialists (core use case) ──
  {
    domain: 'soccer.com',
    name: 'Soccer.com',
    fashionType: 'soccer',
    category: 'clothing',
  },
  {
    domain: 'soccermaster.com',
    name: 'Soccer Master',
    fashionType: 'soccer',
    category: 'clothing',
  },
  {
    domain: 'soccervillage.com',
    name: 'Soccer Village',
    fashionType: 'soccer',
    category: 'clothing',
  },
  { domain: 'weplay.com', name: 'WEPLAY', fashionType: 'soccer', category: 'clothing' },
  {
    domain: 'worldsoccershop.com',
    name: 'World Soccer Shop',
    fashionType: 'soccer',
    category: 'clothing',
  },
  {
    domain: 'prodirectsport.com',
    name: 'Pro:Direct Soccer',
    fashionType: 'soccer',
    category: 'clothing',
  },

  // ── Department / multi-brand fashion ──
  { domain: 'nordstrom.com', name: 'Nordstrom', fashionType: 'department', category: 'clothing' },
  {
    domain: 'nordstromrack.com',
    name: 'Nordstrom Rack',
    fashionType: 'department',
    category: 'clothing',
  },
  { domain: 'macys.com', name: "Macy's", fashionType: 'department', category: 'clothing' },
  {
    domain: 'bloomingdales.com',
    name: "Bloomingdale's",
    fashionType: 'department',
    category: 'clothing',
  },
  {
    domain: 'saksfifthavenue.com',
    name: 'Saks Fifth Avenue',
    fashionType: 'department',
    category: 'clothing',
  },
  {
    domain: 'saksoff5th.com',
    name: 'Saks OFF 5TH',
    fashionType: 'department',
    category: 'clothing',
  },
  {
    domain: 'neimanmarcus.com',
    name: 'Neiman Marcus',
    fashionType: 'department',
    category: 'clothing',
  },
  { domain: 'tjmaxx.tjx.com', name: 'TJ Maxx', fashionType: 'department', category: 'clothing' },
  { domain: 'marshalls.com', name: 'Marshalls', fashionType: 'department', category: 'clothing' },
  { domain: 'burlington.com', name: 'Burlington', fashionType: 'department', category: 'clothing' },
  {
    domain: 'rossstores.com',
    name: 'Ross Dress for Less',
    fashionType: 'department',
    category: 'clothing',
  },
  { domain: 'dillards.com', name: "Dillard's", fashionType: 'department', category: 'clothing' },
  { domain: 'kohls.com', name: "Kohl's", fashionType: 'department', category: 'clothing' },
  { domain: 'jcpenney.com', name: 'JCPenney', fashionType: 'department', category: 'clothing' },
  {
    domain: 'dickssportinggoods.com',
    name: "Dick's Sporting Goods",
    fashionType: 'athletic',
    category: 'clothing',
    localStock: true,
  },
  {
    domain: 'academy.com',
    name: 'Academy Sports',
    fashionType: 'athletic',
    category: 'clothing',
  },
  {
    domain: 'fanatics.com',
    name: 'Fanatics',
    fashionType: 'athletic',
    category: 'clothing',
  },

  // ── Apparel (fast-fashion, mall, DTC, contemporary) ──
  { domain: 'hm.com', name: 'H&M', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'uniqlo.com',
    name: 'Uniqlo',
    fashionType: 'apparel',
    category: 'clothing',
  },
  { domain: 'zara.com', name: 'Zara', fashionType: 'apparel', category: 'clothing' },
  { domain: 'mango.com', name: 'Mango', fashionType: 'apparel', category: 'clothing' },
  { domain: 'asos.com', name: 'ASOS', fashionType: 'apparel', category: 'clothing' },
  { domain: 'gap.com', name: 'Gap', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'bananarepublic.gap.com',
    name: 'Banana Republic',
    fashionType: 'apparel',
    category: 'clothing',
  },
  { domain: 'jcrew.com', name: 'J.Crew', fashionType: 'apparel', category: 'clothing' },
  { domain: 'madewell.com', name: 'Madewell', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'abercrombie.com',
    name: 'Abercrombie & Fitch',
    fashionType: 'apparel',
    category: 'clothing',
  },
  { domain: 'hollisterco.com', name: 'Hollister', fashionType: 'apparel', category: 'clothing' },
  { domain: 'ae.com', name: 'American Eagle', fashionType: 'apparel', category: 'clothing' },
  { domain: 'pacsun.com', name: 'PacSun', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'urbanoutfitters.com',
    name: 'Urban Outfitters',
    fashionType: 'apparel',
    category: 'clothing',
  },
  {
    domain: 'anthropologie.com',
    name: 'Anthropologie',
    fashionType: 'apparel',
    category: 'clothing',
  },
  { domain: 'freepeople.com', name: 'Free People', fashionType: 'apparel', category: 'clothing' },
  { domain: 'express.com', name: 'Express', fashionType: 'apparel', category: 'clothing' },
  { domain: 'forever21.com', name: 'Forever 21', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'fashionnova.com',
    name: 'Fashion Nova',
    fashionType: 'apparel',
    category: 'clothing',
    independent: true,
  },
  { domain: 'revolve.com', name: 'Revolve', fashionType: 'apparel', category: 'clothing' },
  {
    domain: 'chubbiesshorts.com',
    name: 'Chubbies',
    fashionType: 'apparel',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'huckberry.com',
    name: 'Huckberry',
    fashionType: 'apparel',
    category: 'clothing',
    independent: true,
  },
  { domain: 'shopbop.com', name: 'Shopbop', fashionType: 'apparel', category: 'clothing' },

  // ── Luxury multi-brand / designer ──
  { domain: 'ssense.com', name: 'SSENSE', fashionType: 'luxury', category: 'clothing' },
  { domain: 'farfetch.com', name: 'Farfetch', fashionType: 'luxury', category: 'clothing' },
  { domain: 'mrporter.com', name: 'MR PORTER', fashionType: 'luxury', category: 'clothing' },
  { domain: 'net-a-porter.com', name: 'NET-A-PORTER', fashionType: 'luxury', category: 'clothing' },
  { domain: 'endclothing.com', name: 'END.', fashionType: 'luxury', category: 'clothing' },
  { domain: 'italist.com', name: 'Italist', fashionType: 'luxury', category: 'clothing' },
  { domain: 'mytheresa.com', name: 'Mytheresa', fashionType: 'luxury', category: 'clothing' },
  { domain: 'theoutnet.com', name: 'The Outnet', fashionType: 'luxury', category: 'clothing' },
  { domain: 'yoox.com', name: 'YOOX', fashionType: 'luxury', category: 'clothing' },
  { domain: 'luisaviaroma.com', name: 'Luisaviaroma', fashionType: 'luxury', category: 'clothing' },

  // ── Denim / heritage / designer labels ──
  { domain: 'levi.com', name: "Levi's", fashionType: 'apparel', category: 'clothing' },
  { domain: 'ralphlauren.com', name: 'Ralph Lauren', fashionType: 'apparel', category: 'clothing' },
  { domain: 'tommy.com', name: 'Tommy Hilfiger', fashionType: 'apparel', category: 'clothing' },
  { domain: 'calvinklein.com', name: 'Calvin Klein', fashionType: 'apparel', category: 'clothing' },
  { domain: 'lacoste.com', name: 'Lacoste', fashionType: 'apparel', category: 'clothing' },
  { domain: 'hugoboss.com', name: 'Hugo Boss', fashionType: 'apparel', category: 'clothing' },
  { domain: 'guess.com', name: 'Guess', fashionType: 'apparel', category: 'clothing' },
  { domain: 'allsaints.com', name: 'AllSaints', fashionType: 'apparel', category: 'clothing' },
  { domain: 'carhartt.com', name: 'Carhartt', fashionType: 'apparel', category: 'clothing' },
  { domain: 'dickies.com', name: 'Dickies', fashionType: 'apparel', category: 'clothing' },

  // ── Outdoor apparel ──
  { domain: 'patagonia.com', name: 'Patagonia', fashionType: 'outdoor', category: 'clothing' },
  {
    domain: 'thenorthface.com',
    name: 'The North Face',
    fashionType: 'outdoor',
    category: 'clothing',
  },
  { domain: 'columbia.com', name: 'Columbia', fashionType: 'outdoor', category: 'clothing' },
  { domain: 'arcteryx.com', name: "Arc'teryx", fashionType: 'outdoor', category: 'clothing' },
  { domain: 'rei.com', name: 'REI', fashionType: 'outdoor', category: 'clothing' },
  { domain: 'backcountry.com', name: 'Backcountry', fashionType: 'outdoor', category: 'clothing' },
  { domain: 'moosejaw.com', name: 'Moosejaw', fashionType: 'outdoor', category: 'clothing' },
  { domain: 'basspro.com', name: 'Bass Pro Shops', fashionType: 'outdoor', category: 'clothing' },
  { domain: 'cabelas.com', name: "Cabela's", fashionType: 'outdoor', category: 'clothing' },
  { domain: 'burton.com', name: 'Burton', fashionType: 'outdoor', category: 'clothing' },

  // ── Marketplaces (resell the SAME item, new or used — the key comparison for
  //     private-label brands, and broad coverage for everything else) ──
  {
    domain: 'ebay.com',
    name: 'eBay',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
    marketplace: true,
  },
  {
    domain: 'amazon.com',
    name: 'Amazon',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
    marketplace: true,
  },

  // ── Resale (independent by nature) ──
  {
    domain: 'poshmark.com',
    name: 'Poshmark',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'depop.com',
    name: 'Depop',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'grailed.com',
    name: 'Grailed',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
  },
  {
    domain: 'therealreal.com',
    name: 'The RealReal',
    fashionType: 'resale',
    category: 'clothing',
    independent: true,
  },

  // ── Handbags / leather goods (accessory) ──
  { domain: 'toryburch.com', name: 'Tory Burch', fashionType: 'accessories', category: 'clothing' },
  { domain: 'furla.com', name: 'Furla', fashionType: 'accessories', category: 'clothing' },
  { domain: 'mulberry.com', name: 'Mulberry', fashionType: 'accessories', category: 'clothing' },
  {
    domain: 'shinola.com',
    name: 'Shinola',
    fashionType: 'accessories',
    category: 'clothing',
    independent: true,
  },

  // ── Streetwear / action-sports apparel ──
  { domain: 'zumiez.com', name: 'Zumiez', fashionType: 'apparel', category: 'clothing' },
  { domain: 'bootbarn.com', name: 'Boot Barn', fashionType: 'footwear', category: 'clothing' },

  // ── Essentials / denim DTC ──
  {
    domain: 'goodamerican.com',
    name: 'Good American',
    fashionType: 'apparel',
    category: 'clothing',
  },
  {
    domain: 'fruit.com',
    name: 'Fruit of the Loom',
    fashionType: 'apparel',
    category: 'clothing',
    independent: true,
  },

  // ── Eyewear (accessory) ──
  { domain: 'oakley.com', name: 'Oakley', fashionType: 'accessories', category: 'clothing' },
  { domain: 'ray-ban.com', name: 'Ray-Ban', fashionType: 'accessories', category: 'clothing' },

  // ── Jewelry ──
  { domain: 'tiffany.com', name: 'Tiffany & Co.', fashionType: 'jewelry', category: 'jewelry' },
  { domain: 'bluenile.com', name: 'Blue Nile', fashionType: 'jewelry', category: 'jewelry' },
  { domain: 'jamesallen.com', name: 'James Allen', fashionType: 'jewelry', category: 'jewelry' },
  {
    domain: 'brilliantearth.com',
    name: 'Brilliant Earth',
    fashionType: 'jewelry',
    category: 'jewelry',
  },
  { domain: 'kay.com', name: 'Kay Jewelers', fashionType: 'jewelry', category: 'jewelry' },
  { domain: 'zales.com', name: 'Zales', fashionType: 'jewelry', category: 'jewelry' },
  { domain: 'pandora.net', name: 'Pandora', fashionType: 'jewelry', category: 'jewelry' },
  { domain: 'swarovski.com', name: 'Swarovski', fashionType: 'jewelry', category: 'jewelry' },
];

// Private-label / DTC brands: everything they sell is their OWN label, carried
// nowhere else at retail. Comparing a Zara shirt to H&M is pointless — H&M will
// never have that exact shirt. The only place the SAME item shows up cheaper is a
// resale marketplace (Poshmark, Depop, Grailed, The RealReal) or the brand's own
// outlet. Wholesale brands (Nike, adidas, Levi's, Ray-Ban…) are deliberately NOT
// here — they're sold at many retailers.
//
// Used to build the discovery query: an own-label store's NAME is the brand, so
// a generic PDP title ("Oversized Hoodie") still searches as "Zara oversized
// hoodie" rather than as an unbranded garment.
const OWN_LABEL = new Set([
  'hm.com',
  'uniqlo.com',
  'zara.com',
  'mango.com',
  'asos.com',
  'gap.com',
  'bananarepublic.gap.com',
  'jcrew.com',
  'madewell.com',
  'abercrombie.com',
  'hollisterco.com',
  'ae.com',
  'pacsun.com',
  'urbanoutfitters.com',
  'anthropologie.com',
  'freepeople.com',
  'express.com',
  'forever21.com',
  'fashionnova.com',
  'chubbiesshorts.com',
  'gymshark.com',
  'aloyoga.com',
  'vuori.com',
  'lululemon.com',
]);
for (const r of RETAILERS) if (OWN_LABEL.has(r.domain)) r.ownLabel = true;

// An explicit blocklist prevents a child host of an otherwise-supported parent
// domain (oldnavy.gap.com → gap.com) from falling through to that parent.
const EXCLUDED_RETAILER_DOMAINS = new Set(['oldnavy.gap.com', 'oldnavy.com']);

/** The registry entry for a hostname, or `undefined` for an unknown store. */
export function retailerForDomain(hostname: string | undefined | null): Retailer | undefined {
  const host = (hostname || '').replace(/^www\./, '').toLowerCase();
  for (const excluded of EXCLUDED_RETAILER_DOMAINS) {
    if (host === excluded || host.endsWith(`.${excluded}`)) return undefined;
  }
  return RETAILERS.find((r) => host === r.domain || host.endsWith('.' + r.domain));
}
