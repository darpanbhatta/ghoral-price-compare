// The functions in this file are SERIALIZED INTO the Google Shopping page by
// `chrome.scripting.executeScript({ func })`. That imposes one hard rule:
//
//   *** each exported function must be entirely self-contained ***
//
// No imports, no module-scope helpers, no closure over anything outside its own
// body. Only the type-level imports below are allowed, because types are erased
// before the function is ever stringified. If you factor a shared helper out of
// two of these, the injected copy will throw a ReferenceError in the page and
// the reader will report an empty cluster instead of an error — so don't.
//
// Everything returned crosses a structured clone, so return plain data only.
import type { ClickedCardReport, GoogleTile } from './types';

// Runs IN the Google page (serialized via chrome.scripting.executeScript), so it
// must be fully self-contained — no imports, no outer references. Returns plain
// data describing every product tile it can read.
export function extractGoogleShoppingTiles() {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const hostOf = (href: string) => {
    try {
      return new URL(href, location.href).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const isDirectMerchant = (href: string) => {
    try {
      const u = new URL(href, location.href);
      if (!/^https?:$/.test(u.protocol)) return false;
      if (
        /(^|\.)google\.com$/.test(u.hostname) ||
        /(^|\.)gstatic\.com$/.test(u.hostname) ||
        /(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
          u.hostname,
        )
      )
        return false;
      if (
        u.pathname.startsWith('/aclk') ||
        u.pathname.startsWith('/url') ||
        u.pathname.startsWith('/shopping')
      )
        return false;
      return true;
    } catch {
      return false;
    }
  };
  const centsFrom = (text: string | null | undefined) => {
    const m = String(text || '').match(/\$\s?([\d,]+(?:\.\d{2})?)/);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) : null;
  };

  const AUDIENCE_RE =
    /^(men|men's|mens|women|women's|womens|unisex|kids|kids'|youth|boys|boys'|girls|girls'|toddler|infant|baby)$/i;
  const CLOSURE_RE = /^(lace-?up|slip-?on|laceless|velcro|zip|buckle|hook and loop)$/i;

  const pageText = document.body?.innerText?.slice(0, 5000) || '';
  const surface = `${location.href}\n${document.title}\n${pageText}`;
  const consent = /before you continue|consent\.google\.com|agree to the use of cookies/i.test(
    surface,
  );
  // Google has decided this session's traffic looks automated and is asking for
  // a CAPTCHA. Detecting it matters for one reason: a reader that cannot tell
  // keeps re-requesting, which is precisely the behaviour that provoked the
  // challenge. The caller stops the whole read on this — no more cards, no
  // retries — and tells the shopper to complete it themselves in their own tab.
  // Nothing here attempts to read, solve, or work around the challenge.
  const rateLimited =
    /\/sorry\/|unusual traffic|not a robot|recaptcha/i.test(surface) ||
    Boolean(document.querySelector('form#captcha-form, iframe[src*="recaptcha"]'));

  // ── Class-agnostic tile detection ──────────────────────────────────────────
  // Google's Shopping markup differs by account / experiment / signed-in state,
  // so fixed classes (.pla-unit, .ropLT) miss entire layouts — the cause of the
  // "0 tiles" runs. A product tile is instead found STRUCTURALLY: the smallest
  // ancestor of a price that also holds a link and a product-length title. This
  // works on any Shopping layout, whatever the source site the shopper came from.
  const isPriceLeaf = (el: Element) =>
    el.children.length <= 2 && /^\s*\$\d[\d,]*(?:\.\d{2})?\s*$/.test(el.textContent || '');
  const priceLeaves = [...document.querySelectorAll<HTMLElement>('span, b, div, td')].filter(
    isPriceLeaf,
  );
  const tileSet = new Set<HTMLElement>();
  for (const price of priceLeaves) {
    let node = price;
    for (let i = 0; i < 9 && node.parentElement && node !== document.body; i += 1) {
      node = node.parentElement;
      const txt = clean(node.textContent);
      if (
        node.querySelector<HTMLElement>('a[href], [role="link"]') &&
        txt.length >= 20 &&
        txt.length <= 700
      ) {
        tileSet.add(node);
        break;
      }
    }
  }
  // Keep only the innermost tiles (drop any that contain another detected tile).
  const detected = [...tileSet];
  const tiles = detected.filter((t) => !detected.some((o) => o !== t && t.contains(o)));

  const titleOf = (tile: HTMLElement) => {
    const heading = tile.querySelector<HTMLElement>('[role="heading"]');
    if (heading && clean(heading.textContent)) return clean(heading.textContent);
    const alt = tile.querySelector<HTMLElement>('img[alt]')?.getAttribute('alt');
    if (alt && clean(alt).length > 8) return clean(alt);
    // Longest text line with letters that is not a price / rating / short chip.
    return (
      (tile.innerText || tile.textContent || '')
        .split(/\n|·/)
        .map(clean)
        .filter((t) => t.length >= 10 && /[a-z]/i.test(t) && !t.startsWith('$') && !/^\(\d/.test(t))
        .sort((a: string, b: string) => b.length - a.length)[0] || ''
    );
  };

  const seen = new Set<string>();
  const out: GoogleTile[] = [];
  let directMerchantTiles = 0;
  for (const tile of tiles) {
    const link = [...tile.querySelectorAll<HTMLElement>('a[href]')]
      .map((a) => a.getAttribute('href') || '')
      .find(isDirectMerchant);
    const title = clean(titleOf(tile));
    if (!title) continue;
    const url = link ? new URL(link, location.href).href : '';
    const priceCents = centsFrom(tile.textContent);
    const cardKey = url || `${title}|${priceCents || ''}`;
    if (seen.has(cardKey)) continue;
    seen.add(cardKey);
    if (url) directMerchantTiles += 1;

    const sellerEl = tile.querySelector<HTMLElement>('[aria-label^="From "]');
    const seller = sellerEl
      ? clean(sellerEl.getAttribute('aria-label')).replace(/^From /, '')
      : hostOf(url) || 'Google Shopping';

    // Attribute chips are single-word/short spans between "·" separators.
    const chips = [...tile.querySelectorAll<HTMLElement>('span')]
      .map((s) => clean(s.textContent))
      .filter((t) => t && t !== '·' && t.length <= 60 && !t.includes('$') && !/^\(\d/.test(t));
    const attrs: Record<string, string> = {};
    for (const c of chips) {
      if (!attrs.gender && AUDIENCE_RE.test(c))
        attrs.gender = c.replace(/'s$|s$/i, '').toLowerCase();
      else if (!attrs.closure && CLOSURE_RE.test(c)) attrs.closure = c.toLowerCase();
      else if (!attrs.color && c.includes('/'))
        attrs.color = c.split('/')[0].trim().toLowerCase().replace(/\s+/g, '');
    }

    const img = tile.querySelector<HTMLElement>('img');
    out.push({
      title,
      url,
      domain: hostOf(url),
      seller,
      priceCents,
      imageUrl:
        (img && ((img as HTMLImageElement).src || img.getAttribute('data-src'))) || undefined,
      attributes: attrs,
    });
  }

  // When the known selectors find nothing but the page clearly has products
  // (prices present), sample the real DOM structure around a few price nodes so
  // the correct selectors can be written for this account's Shopping layout.
  const sample: {
    tag: string;
    cls: string;
    img: boolean;
    text: string;
    hrefs: string[];
  }[] = [];
  if (!out.length && /\$\d/.test(pageText)) {
    const priceLeaves = [...document.querySelectorAll<HTMLElement>('a, div, span, td')].filter(
      (el) =>
        el.children.length <= 2 && /^\s*\$\d[\d,]*(?:\.\d{2})?\s*$/.test(el.textContent || ''),
    );
    const seenCard = new Set<HTMLElement>();
    for (const leaf of priceLeaves) {
      let node = leaf;
      for (let i = 0; i < 7 && node.parentElement; i += 1) {
        node = node.parentElement;
        if ((node.textContent || '').length > 40 && node.querySelector<HTMLElement>('a[href]'))
          break;
      }
      if (seenCard.has(node)) continue;
      seenCard.add(node);
      const hrefs = [...node.querySelectorAll<HTMLElement>('a[href]')].slice(0, 2).map((a) => {
        try {
          const u = new URL(a.getAttribute('href') || '', location.href);
          return /(^|\.)google\.com$/.test(u.hostname)
            ? `G:${u.pathname.slice(0, 22)}`
            : `M:${u.hostname.replace(/^www\./, '')}`;
        } catch {
          return 'x';
        }
      });
      sample.push({
        tag: node.tagName,
        cls: String(node.className || '').slice(0, 44),
        img: Boolean(node.querySelector<HTMLElement>('img')),
        text: (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90),
        hrefs,
      });
      if (sample.length >= 6) break;
    }
  }

  // Which currency is this Shopping surface priced in? Google localizes by IP,
  // so a shopper travelling outside the US gets ¥/€/£ prices the rest of this
  // reader (and the whole USD pipeline) cannot use. Only call it non-US when
  // there are clearly foreign prices and NO dollar prices at all, so a lone
  // stray symbol on a genuine US page never trips it.
  const currency = (() => {
    const usd = (pageText.match(/\$\s?\d/g) || []).length;
    const jpy = (pageText.match(/[¥￥]\s?\d|\d[\d,]*\s*円/g) || []).length;
    const eur = (pageText.match(/€\s?\d|\d[\d.,]+\s*€/g) || []).length;
    const gbp = (pageText.match(/£\s?\d/g) || []).length;
    const nonUsd = jpy + eur + gbp;
    if (usd === 0 && nonUsd >= 3)
      return jpy >= eur && jpy >= gbp ? 'JPY' : eur >= gbp ? 'EUR' : 'GBP';
    return usd > 0 ? 'USD' : null;
  })();

  return {
    tiles: out,
    diagnostics: {
      title: clean(document.title).slice(0, 180),
      consent,
      rateLimited,
      currency,
      selectorCounts: {
        plaUnit: document.querySelectorAll<HTMLElement>('.pla-unit').length,
        topPlaGroupInner: document.querySelectorAll<HTMLElement>('.top-pla-group-inner').length,
        ropLT: document.querySelectorAll<HTMLElement>('.ropLT').length,
        productHeadings: document.querySelectorAll<HTMLElement>('[role="heading"]').length,
        productViewerCards: document.querySelectorAll<HTMLElement>(
          '[role="button"][aria-label*="Go to product viewer" i]',
        ).length,
        priceNodes: (pageText.match(/\$\d/g) || []).length,
        bodyChars: pageText.length,
        productCards: tiles.length,
        cardsWithDirectMerchantLinks: directMerchantTiles,
        directLinks: [...document.querySelectorAll<HTMLElement>('a[href]')].filter((a) =>
          isDirectMerchant(a.getAttribute('href') || ''),
        ).length,
      },
      sample,
    },
  };
}

// Select the product tile that best represents the page the shopper is viewing.
// This opens Google's product detail surface, whose right-hand panel contains
// the authoritative same-product seller cluster shown in the Shopping UI.
export function openBestGoogleShoppingProduct(
  targetTitle: string | null | undefined,
  activate = false,
  candidateIndex = 0,
  targetSurface: string | null = null,
  targetStyleCode: string | null = null,
  targetTier: string | null = null,
  targetGarment: string | null = null,
  targetAudience: string | null = null,
  targetColor: string | null = null,
  sourceDomain: string | null = null,
  sourceBrand: string | null = null,
  sourceFootwear = false,
  sourceApparel = false,
  targetAthlete: string | null = null,
): ClickedCardReport {
  // Ranked grid card. Declared inline because this whole function is
  // serialized into the Google page and must not reference module scope.
  interface RankedCard {
    tile: HTMLElement;
    heading: string;
    score: number;
    matches: number;
    identityMatches: number;
    genericMatches: number;
    extras: number;
    surfaceMatch: number;
    tierMatch: number;
    athleteMatch: number;
    garmentMatch: number;
    audienceMatch: number;
    codeMatch: number;
    brandMatch: number;
    brandTitleMatch: number;
    colorMatch: number;
    tileColor: string | null;
  }

  // Compare normalized title words, not their order or exact punctuation. A
  // retailer can append “Firm-Ground Soccer Cleats” or omit a word, but the
  // Google card with the most shared product words must win.
  // Google commonly abbreviates a soleplate as “FG”, while a product page
  // spells it “firm ground”. Expand both the target and its cards before word
  // scoring: otherwise one physical variant loses two overlap points and can
  // miss the confidence floor despite being the exact product. Keep this
  // scoped to football footwear so an unrelated “AG” brand name is untouched.
  const clean = (s: string | null | undefined) => {
    let text = String(s || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (
      /\b(?:cleats?|football boots?|soccer (?:cleats?|boots?)|firm ground|artificial ground|soft ground|multi ground|turf|indoor|morelia|mercurial|superfly|phantom|tiempo|predator|f50|copa)\b/.test(
        text,
      )
    ) {
      const SURFACES: Record<string, string> = {
        fg: 'firm ground',
        ag: 'artificial ground',
        sg: 'soft ground',
        mg: 'multi ground',
        tf: 'turf',
        ic: 'indoor court',
      };
      text = text.replace(
        /\b(fg|ag|sg|mg|tf|ic)\b/g,
        (_code, code: string) => SURFACES[code] ?? code,
      );
    }
    return text;
  };
  const normalizedTarget = clean(targetTitle);
  const normalizedTargetAthlete = clean(targetAthlete);
  // Match the athlete by its distinctive name tokens, not the full canonical
  // name: Google cards almost always print just the surname ("Mbappé"), not
  // "Kylian Mbappé", so requiring the whole string skipped every real card —
  // including the exact style-code one. Drop short/generic tokens ("jr",
  // "junior") so a surname-only card still matches without false positives.
  const athleteTokens = normalizedTargetAthlete
    .split(' ')
    .filter((word) => word.length >= 4 && !['junior', 'senior'].includes(word));
  const target = [...new Set(normalizedTarget.split(' ').filter(Boolean))];
  const requiredNumbers = target.filter((word) => /^\d+$/.test(word));
  // Every normalized title word participates in the primary score. The user
  // expects the card with the most words in common to win, regardless of word
  // order. Product/model words are retained only as a tie-breaker.
  const genericWords = new Set([
    'adidas',
    'nike',
    'puma',
    'reebok',
    'new',
    'men',
    'mens',
    'women',
    'womens',
    'woman',
    'ladies',
    'unisex',
    'kids',
    'youth',
    'boys',
    'girls',
    'apparel',
    'clothing',
    'wear',
    'track',
    'pants',
    'pant',
    'jacket',
    'top',
    'shoe',
    'shoes',
    'sneaker',
    'sneakers',
    'cleat',
    'cleats',
    'soccer',
    'football',
    'running',
    'training',
    'firm',
    'ground',
    'high',
    'low',
  ]);
  const identityWords = target.filter((word) => !genericWords.has(word));

  // Sponsored tiles carry a DIRECT merchant link and, when clicked, navigate
  // straight to that store's ad — they never open Google's same-product seller
  // cluster. The ORGANIC tiles (no direct off-Google link) are the ones whose
  // click opens the buying-options / "More stores" panel. Detect tiles
  // structurally (class-agnostic) and prefer organic ones.
  const clz = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const hasDirectMerchantLink = (tile: HTMLElement) =>
    [...tile.querySelectorAll<HTMLElement>('a[href]')].some((a) => {
      try {
        const u = new URL(a.getAttribute('href') || '', location.href);
        return (
          /^https?:$/.test(u.protocol) &&
          !/(^|\.)google\.com$/.test(u.hostname) &&
          !u.pathname.startsWith('/aclk')
        );
      } catch {
        return false;
      }
    });
  const viewerTitle = (tile: HTMLElement) => {
    const label = clz(tile.getAttribute?.('aria-label'));
    if (!/go to product viewer/i.test(label)) return '';
    // The current Shopping surface puts the real title in the accessible card
    // label: "Title. Current Price: $… Go to product viewer for this item."
    return clz(label.split(/current price:/i)[0])
      .replace(/\b\d+% off\b/gi, '')
      .trim();
  };
  const titleOf = (tile: HTMLElement) => {
    const viewer = viewerTitle(tile);
    if (viewer) return viewer;
    const h = tile.querySelector<HTMLElement>('[role="heading"]');
    if (h && clz(h.textContent)) return clz(h.textContent);
    const alt = tile.querySelector<HTMLElement>('img[alt]')?.getAttribute('alt');
    if (alt && clz(alt).length > 8) return clz(alt);
    return (
      (tile.innerText || tile.textContent || '')
        .split(/\n|·/)
        .map(clz)
        .filter((t) => t.length >= 10 && /[a-z]/i.test(t) && !t.startsWith('$') && !/^\(\d/.test(t))
        .sort((a: string, b: string) => b.length - a.length)[0] || ''
    );
  };
  const isPriceLeaf = (el: Element) =>
    el.children.length <= 2 && /^\s*\$\d[\d,]*(?:\.\d{2})?\s*$/.test(el.textContent || '');
  const tileSet = new Set<HTMLElement>();
  for (const price of [...document.querySelectorAll<HTMLElement>('span, b, div, td')].filter(
    isPriceLeaf,
  )) {
    let node = price;
    for (let i = 0; i < 9 && node.parentElement && node !== document.body; i += 1) {
      node = node.parentElement;
      const txt = clz(node.textContent);
      if (
        node.querySelector<HTMLElement>('a[href], [role="link"]') &&
        txt.length >= 20 &&
        txt.length <= 700
      ) {
        tileSet.add(node);
        break;
      }
    }
  }
  const viewerCards = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="button"][aria-label*="Go to product viewer" i]',
    ),
  ];
  // Google’s modern organic results are accessible buttons. A generic price
  // descendant often sits inside each button, so the old innermost-card rule
  // accidentally removed the *real* product viewer card we need to click.
  // Prefer those cards outright; only use structural cards on older layouts.
  const structural = [...tileSet].filter(
    (t, _i, arr) => !arr.some((o) => o !== t && t.contains(o)),
  );
  const detected = viewerCards.length ? viewerCards : structural;
  const organic = detected.filter((t) => !hasDirectMerchantLink(t) && titleOf(t));
  const pool = organic.length ? organic : detected;

  // Cleat surface (FG/AG/SG/MG/TF/IC) is a hard variant. The target title often
  // omits it (Nike's PDP heading is just "…Vapor 17 Elite"), so the caller
  // passes the surface it read from the URL. A firm-ground source must never
  // open a soft-/artificial-ground card just because that card has fewer extra
  // words — that was picking "Elite SE AG" over "Elite FG Soccer Cleats".
  const surfaceOf = (text: string) => {
    const t = ` ${text} `;
    if (/ firm ground | fg /.test(t)) return 'fg';
    // Retailers write AG as "Artificial Grass" far more often than
    // "Artificial Ground" — adidas's own PDP title does. Missing the synonym
    // let an AG boot pass the firm-ground gate as an unknown surface.
    if (/ artificial (?:ground|grass) | ag /.test(t)) return 'ag';
    if (/ soft ground | sg /.test(t)) return 'sg';
    if (/ multi ground | mg /.test(t)) return 'mg';
    if (/ turf | tf /.test(t)) return 'tf';
    if (/ indoor | futsal | ic /.test(t)) return 'ic';
    return null;
  };
  // Cleat TIER (Pro/Elite/Academy/Club/…) is a hard variant — a Pro Mbappé must
  // not open the Elite Mbappé card just because both say "Kylian Mbappé". The
  // caller passes the tier it read from the URL slug ("…-pro-…").
  const tierOf = (text: string) => {
    const t = ` ${text} `;
    if (t.includes(' elite ')) return 'elite';
    if (t.includes(' pro ') || t.includes('professional')) return 'pro';
    if (t.includes(' academy ')) return 'academy';
    if (t.includes(' club ')) return 'club';
    if (t.includes(' league ')) return 'league';
    if (t.includes(' ultimate ')) return 'ultimate';
    return null;
  };
  // Apparel's hard identity is the garment, not a collection name. This
  // mirrors the cleat surface/tier guard above, but keeps deliberately vague
  // words like "top" out of the vocabulary. Google frequently drops a type
  // from a title, so unknown remains eligible; only an explicit conflict is
  // excluded.
  const garmentOf = (text: string) => {
    const t = ` ${clean(text).replace(/-/g, ' ')} `;
    const rules: [string, string[]][] = [
      [
        'set',
        [
          'tracksuit',
          'track suit',
          'matching set',
          'co ord',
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
      ['sweatshirt', ['crewneck sweatshirt', 'crew neck', 'sweatshirt', 'pullover']],
      [
        'tee',
        [
          'long sleeve t shirt',
          't shirt',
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
    for (const [garment, terms] of rules)
      if (terms.some((term: string) => t.includes(` ${term} `))) return garment;
    return null;
  };
  // Kept in step with core/fashion.ts's GENDER_RULES by hand: this function is
  // serialized into Google's page, so it cannot import the shared vocabulary.
  // Youth is tested FIRST because a kids' listing routinely also says "boys'
  // men's sizing"; "baby" is excluded because it collides with "Baby Blue".
  const audienceOf = (text: string) => {
    const t = ` ${clean(text)} `;
    if (
      /\b(?:kids?|youth|juniors?|boys?|girls?|toddler|infant|child|children|grade\s?school|pre\s?school|preschool|jr|gs|ps|td)\b/.test(
        t,
      )
    )
      return 'youth';
    if (/\b(?:women|womens|woman|female|ladies)\b/.test(t)) return 'women';
    if (/\b(?:men|mens|man|male)\b/.test(t)) return 'men';
    return null;
  };
  // Colorway for clothing. Coarse buckets group shades a retailer spells a dozen
  // ways (sail/ivory/cream → white, tan/camel/khaki → beige) so the black hoodie
  // is not matched to the beige one, without splitting near-identical shades.
  const COLOR_BUCKET: Record<string, string> = {
    black: 'black',
    jet: 'black',
    onyx: 'black',
    white: 'white',
    ivory: 'white',
    cream: 'white',
    sail: 'white',
    bone: 'white',
    chalk: 'white',
    ecru: 'white',
    grey: 'grey',
    gray: 'grey',
    charcoal: 'grey',
    silver: 'grey',
    slate: 'grey',
    ash: 'grey',
    heather: 'grey',
    graphite: 'grey',
    beige: 'beige',
    tan: 'beige',
    camel: 'beige',
    khaki: 'beige',
    sand: 'beige',
    taupe: 'beige',
    stone: 'beige',
    oatmeal: 'beige',
    brown: 'brown',
    chocolate: 'brown',
    coffee: 'brown',
    mocha: 'brown',
    espresso: 'brown',
    navy: 'blue',
    blue: 'blue',
    royal: 'blue',
    cobalt: 'blue',
    teal: 'blue',
    sky: 'blue',
    denim: 'blue',
    indigo: 'blue',
    red: 'red',
    crimson: 'red',
    burgundy: 'red',
    maroon: 'red',
    wine: 'red',
    pink: 'pink',
    rose: 'pink',
    blush: 'pink',
    fuchsia: 'pink',
    magenta: 'pink',
    coral: 'pink',
    green: 'green',
    olive: 'green',
    sage: 'green',
    mint: 'green',
    forest: 'green',
    lime: 'green',
    emerald: 'green',
    yellow: 'yellow',
    gold: 'yellow',
    mustard: 'yellow',
    orange: 'orange',
    rust: 'orange',
    terracotta: 'orange',
    purple: 'purple',
    violet: 'purple',
    lavender: 'purple',
    plum: 'purple',
    lilac: 'purple',
    striped: 'striped',
    plaid: 'plaid',
    camouflage: 'camo',
    camo: 'camo',
  };
  const colorOf = (text: string): string | null => {
    for (const word of clean(text).split(' ')) {
      const bucket = COLOR_BUCKET[word];
      if (bucket) return bucket;
    }
    return null;
  };
  const sourceColorBucket = targetColor
    ? (COLOR_BUCKET[String(targetColor).toLowerCase()] ?? null)
    : null;
  // A cleat's full style code (e.g. IF8507-101) uniquely identifies the exact
  // COLORWAY. Google sometimes prints it in a tile title ("…Fg If8507-101
  // White…"), so a tile carrying the source's code is the exact colorway — the
  // strongest possible signal, stronger than any word overlap. `clean` turns the
  // dash into a space, so normalize the source code the same way to match.
  const normCode = targetStyleCode
    ? String(targetStyleCode)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
    : '';
  // Prefer the product's OWN brand/retailer listing among otherwise-equal cards.
  // Google splits a cleat across several product cards — a reseller's "Break 'Em
  // Pack" card (tokyofootball.sg, in SGD), the standard card (Nike), an SE card —
  // and word overlap can't tell them apart because the brand word is generic.
  // The card whose seller is the source's own brand (or the exact retailer the
  // shopper is on) is the authoritative match, so a Nike-sold Vapor 17 card beats
  // a reseller's card for a nike.com source.
  const srcBrand = String(sourceBrand || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const srcDomain = String(sourceDomain || '')
    .toLowerCase()
    .replace(/^www\./, '');
  const sellerTextOf = (tile: HTMLElement) => {
    const parts = [];
    const from = tile.querySelector<HTMLElement>('[aria-label^="From "]');
    if (from) parts.push(from.getAttribute('aria-label') || '');
    for (const a of tile.querySelectorAll<HTMLElement>('a[href]')) {
      try {
        const u = new URL(a.getAttribute('href') || '', location.href);
        if (/^https?:$/.test(u.protocol) && !/(^|\.)google\.com$/.test(u.hostname))
          parts.push(u.hostname);
      } catch {
        /* not a usable merchant link */
      }
    }
    for (const line of (tile.innerText || '').split('\n').map(clz)) {
      if (
        line &&
        line.length < 40 &&
        (/&\s*more/i.test(line) || /\.[a-z]{2,}/i.test(line) || /^by\s/i.test(line))
      )
        parts.push(line);
    }
    return parts.join(' ').toLowerCase();
  };
  const brandMatchOf = (tile: HTMLElement) => {
    if (!srcBrand && !srcDomain) return 0;
    const s = sellerTextOf(tile);
    if (!s) return 0;
    if (srcDomain && s.includes(srcDomain)) return 1;
    if (srcBrand && srcBrand.length >= 3 && s.replace(/[^a-z0-9]/g, '').includes(srcBrand))
      return 1;
    return 0;
  };
  // Apparel identity is anchored by the BRAND in the title. A generic garment
  // name ("Oversized Hoodie") matches every brand's hoodie on word overlap, so
  // for clothing we first keep only cards whose title carries the source brand.
  // The brand is matched as a consecutive token run ("H&M" → ["h","m"]) so it is
  // robust to the ampersand and never fires on a coincidental "…fresh mint…".
  const brandTokens = String(sourceBrand || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const headingHasBrand = (heading: string) => {
    if (!brandTokens.length) return false;
    const words = heading.split(' ').filter(Boolean);
    for (let i = 0; i + brandTokens.length <= words.length; i += 1) {
      let hit = true;
      for (let j = 0; j < brandTokens.length; j += 1) {
        if (words[i + j] !== brandTokens[j]) {
          hit = false;
          break;
        }
      }
      if (hit) return true;
    }
    return false;
  };
  const ranked: RankedCard[] = [];
  for (const tile of pool) {
    const heading = clean(titleOf(tile));
    if (!heading) continue;
    const words = new Set(heading.split(' '));
    // A generation/style number is not interchangeable: Superfly 10 is never
    // a fallback for Superfly 11, even if the other words overlap strongly.
    if (requiredNumbers.some((word) => !words.has(word))) continue;
    // Exclude an EXPLICITLY conflicting surface; a surface-less card stays
    // eligible so we never over-filter when Google omits the ground type.
    const tileSurface = surfaceOf(heading);
    if (targetSurface && tileSurface && tileSurface !== targetSurface) continue;
    const surfaceMatch = targetSurface && tileSurface === targetSurface ? 1 : 0;
    // Exclude an EXPLICITLY conflicting tier (Pro vs Elite vs Academy…); an
    // unstated tier stays eligible so we never over-filter.
    const tileTier = tierOf(heading);
    if (targetTier && tileTier && tileTier !== targetTier) continue;
    const tierMatch = targetTier && tileTier === targetTier ? 1 : 0;
    // The exact style code is proof of the same colorway, so it overrides the
    // softer name-based gates below (a card carrying "IO3791-701" is the boot
    // even if its title omits the athlete).
    const codeMatch = normCode && heading.includes(normCode) ? 1 : 0;
    // Player-named boots are signature editions. Unlike a generic feature word,
    // the athlete must be printed on the selected Google card: accepting an
    // unnamed card here is how a João Félix Alpha 3 became the normal Alpha 3.
    // Any distinctive name token counts (see athleteTokens), so a card printing
    // only the surname still qualifies; an exact style-code card is exempt.
    const athleteMatch =
      athleteTokens.length && athleteTokens.some((word) => heading.includes(word)) ? 1 : 0;
    if (athleteTokens.length && !athleteMatch && !codeMatch) continue;
    const tileGarment = garmentOf(heading);
    if (targetGarment && tileGarment && tileGarment !== targetGarment) continue;
    const garmentMatch = targetGarment && tileGarment === targetGarment ? 1 : 0;
    const tileAudience = audienceOf(heading);
    if (targetAudience && tileAudience && tileAudience !== targetAudience) continue;
    const audienceMatch = targetAudience && tileAudience === targetAudience ? 1 : 0;
    const brandMatch = brandMatchOf(tile);
    const brandTitleMatch = headingHasBrand(heading) ? 1 : 0;
    const tileColor = sourceColorBucket ? colorOf(heading) : null;
    const colorMatch = sourceColorBucket && tileColor === sourceColorBucket ? 1 : 0;
    const matches = target.filter((word) => words.has(word)).length;
    const identityMatches = identityWords.filter((word) => words.has(word)).length;
    const genericMatches = matches - identityMatches;
    const extras = [...words].filter((word) => !target.includes(word)).length;
    const score = matches / Math.max(1, target.length);
    ranked.push({
      tile,
      heading,
      score,
      matches,
      identityMatches,
      genericMatches,
      extras,
      surfaceMatch,
      tierMatch,
      athleteMatch,
      garmentMatch,
      audienceMatch,
      codeMatch,
      brandMatch,
      brandTitleMatch,
      colorMatch,
      tileColor,
    });
  }
  // Exact style code = exact colorway. If any tile carries the source code, pick
  // from those outright (bypassing the word-overlap tie), so the shopper's own
  // colorway wins over a differently-named sibling. Otherwise fall back to the
  // surface-aware word-overlap ranking.
  // APPAREL BRAND GATE. A garment's brand is a hard identity — an "H&M Hoodie"
  // is not a "Zara Hoodie" — but the title alone is generic. When the source
  // brand appears in any candidate card's title, keep only those before ranking,
  // which drops the wrong-brand card Google may have ranked first. Adaptive: if
  // no card carries the brand (every seller dropped it from the title), fall back
  // to the full set so the comparison is never emptied.
  const brandTitleMatched =
    sourceApparel && brandTokens.length
      ? ranked.filter((candidate) => candidate.brandTitleMatch)
      : [];
  const pool2 = brandTitleMatched.length ? brandTitleMatched : ranked;
  // Colorway gate (same adaptive shape as the brand gate): once the source color
  // is known, keep only same-color cards when any exist, else keep the pool so a
  // listing that omits the color word never empties the comparison.
  const colorMatched = sourceColorBucket ? pool2.filter((candidate) => candidate.colorMatch) : [];
  const pool3 = colorMatched.length ? colorMatched : pool2;
  const codeMatched = normCode ? pool3.filter((candidate) => candidate.codeMatch) : [];
  // Google puts the exact Shopping cluster unusually early for fashion and
  // footwear: in practice it is almost always in the first five cards, most
  // often one of the first two. Preserve that useful ranking signal, but only
  // after surface/tier/athlete/garment/audience gates above have excluded known
  // wrong variants. A later card remains available when the early cards cannot
  // meet the normal identity threshold.
  const minimumMatches = Math.max(3, Math.ceil(target.length * 0.6));
  const isQualified = (candidate: RankedCard) =>
    candidate.codeMatch || candidate.matches >= minimumMatches;
  const firstTwoQualified = pool3.slice(0, 2).filter(isQualified);
  const firstFiveQualified = pool3.slice(0, 5).filter(isQualified);
  const prioritizedPool = firstTwoQualified.length
    ? firstTwoQualified
    : firstFiveQualified.length
      ? firstFiveQualified
      : pool3;
  const bestMatches = Math.max(...prioritizedPool.map((candidate) => candidate.matches), 0);
  // Hard variants (surface, then tier) win the tie first; among those, the
  // source's own brand/retailer listing beats a reseller's card; only then do
  // word counts decide.
  const byTieBreak = (a: RankedCard, b: RankedCard) =>
    b.surfaceMatch - a.surfaceMatch ||
    b.tierMatch - a.tierMatch ||
    b.athleteMatch - a.athleteMatch ||
    b.colorMatch - a.colorMatch ||
    b.brandMatch - a.brandMatch ||
    b.garmentMatch - a.garmentMatch ||
    b.audienceMatch - a.audienceMatch ||
    b.identityMatches - a.identityMatches ||
    a.extras - b.extras;

  // FOOTWEAR + COLORWAY: when the query carries the exact style code (the
  // colorway read from the URL), Google ranks the exact product FIRST. For shoes
  // and cleats that first organic tile is reliably the exact match even when its
  // heading never prints the code — so trust page order instead of re-deriving a
  // best-fit by word overlap, which can tie a reseller's sibling card (e.g. a
  // "Break 'Em Pack" listing). The hard surface/tier/number filters have already
  // run, so `ranked` is in page order with wrong variants removed. A tile that
  // literally carries the code (codeMatched) is still more explicit and wins;
  // code-less or non-footwear searches keep the word-overlap ranking.
  //
  // FIRST TILE = THE PRODUCT. Google ranks the exact item first, and this holds
  // for clothes as strongly as for cleats. We trust that first (gated) tile —
  // rather than re-deriving a best-fit by word overlap — in three cases:
  //   • footwear with a style code (the colorway is proof), or
  //   • branded apparel with a style code, or
  //   • codeless apparel whose brand (and color, when known) is CONFIRMED among
  //     the tiles — H&M/Levi's have no code, but once the pool is filtered to the
  //     right brand and colorway, the first card is the product.
  // In the confirmed case the identity is already proven by the gates, so it
  // skips the word-overlap floor too. When apparel is NOT confirmed (brand not
  // found in any tile, or unknown), we keep the floor + word ranking, and a first
  // tile that is too thin falls through to the next-best-tile search fallback.
  const apparelIdentified = Boolean(
    sourceApparel && brandTitleMatched.length && (!sourceColorBucket || colorMatched.length),
  );
  const trustFirstTile = Boolean(
    prioritizedPool.length &&
    !codeMatched.length &&
    (((sourceFootwear || sourceApparel) && normCode) || apparelIdentified),
  );
  // Do not arbitrarily discard a different Google product card that has the same
  // highest word-overlap score. Each tied card can own a separate seller cluster,
  // so the caller opens every tied candidate and merges its offers.
  const scoreTied = codeMatched.length
    ? codeMatched.slice().sort(byTieBreak)
    : trustFirstTile
      ? prioritizedPool
      : prioritizedPool.filter((candidate) => candidate.matches === bestMatches).sort(byTieBreak);
  // Read the ACTUAL first two product cards Google shows, by page position — not
  // the first two that happen to print the colorway code. Google ranks the exact
  // product into the leading cards, and the top card is usually the aggregated
  // cluster with the MOST sellers (e.g. "Hibbett & more"), which a code filter
  // would drop. Position wins: the hard variant gates above already removed wrong
  // surfaces / tiers / athletes / generations, so the first two of pool3 are the
  // first two correct-variant cards on the page. Their merchant rows are merged
  // later by domain, so opening both never double-counts a seller.
  const firstTwoByPosition = pool3.slice(0, 2);
  // Alongside the first two positional cards, still find the best TITLE match
  // anywhere in the results — an exact style code is strongest, otherwise the
  // highest word overlap that clears the identity floor. Google sometimes ranks
  // the true title match below position two, so it is opened as an extra
  // candidate and its sellers merged in, rather than being missed.
  const titleRanked = codeMatched.length
    ? codeMatched.slice().sort(byTieBreak)
    : pool3.slice().sort((a, b) => b.matches - a.matches || byTieBreak(a, b));
  const bestTitleMatch =
    titleRanked.find((candidate) => candidate.codeMatch || candidate.matches >= minimumMatches) ||
    null;
  // THE FIRST TWO ROWS. Google routinely splits one product's merchants across
  // several cards — the same item appears again beside or below the top card
  // with a different subset of sellers. Taking only the top two cards plus the
  // single best title match therefore stops at the first match and misses the
  // rest, and when the brand/colour gate narrows the pool to one card it stops
  // after one card entirely.
  //
  // Rows are measured from geometry, not a fixed card count: Google renders two
  // to four columns depending on viewport and layout, so slicing a constant
  // would read half a row on one layout and three rows on another. Tiles are
  // bucketed by their top edge, with a tolerance because cards in a row are not
  // pixel-aligned. Where geometry is unavailable (a tab that never painted)
  // this falls back to eight cards, roughly two rows of four.
  const rowsOf = (cards: RankedCard[], rowCount: number): RankedCard[] => {
    const ROW_TOLERANCE_PX = 40;
    const FALLBACK_CARDS = 8;
    const placed = cards
      .map((card) => {
        const rect = card.tile.getBoundingClientRect();
        return { card, top: rect.top, left: rect.left };
      })
      .sort((a, b) => a.top - b.top || a.left - b.left);
    if (!placed.length || placed.every(({ top, left }) => top === 0 && left === 0))
      return cards.slice(0, FALLBACK_CARDS);
    const out: RankedCard[] = [];
    let rowTop: number | null = null;
    let rows = 0;
    for (const { card, top } of placed) {
      if (rowTop === null || Math.abs(top - rowTop) > ROW_TOLERANCE_PX) {
        rows += 1;
        if (rows > rowCount) break;
        rowTop = top;
      }
      out.push(card);
    }
    return out;
  };
  // Measured over pool3 — the SAME pool every other candidate path uses, after
  // the hard variant gates (surface, tier, athlete, garment, audience,
  // generation) and the adaptive brand and colour gates.
  //
  // Drawing this from `ranked` instead was a mistake: a Shopping grid for one
  // boot is mostly its own siblings (Pro, League, Kids, Artificial Grass,
  // Laceless), and several of those clear the word-overlap floor comfortably
  // because they share almost every title word. Widening the window must widen
  // how MANY correct-variant cards are considered, never which variants count
  // as correct.
  //
  // Every qualifying card in the window becomes a candidate — the caller opens
  // each one — but they are ordered best-match-first. That ordering is what
  // makes the caller's time budget safe to run out: it spends the budget on the
  // strongest matches, and the cards it never reaches are the weakest ones.
  //
  // Correctness here rests entirely on pool3's gates, not on this bar. A wrong
  // VARIANT (Pro, League, Kids, Artificial Grass) is already gone; what is left
  // is the same boot listed more than once, which is exactly what we want to
  // open and merge.
  const twoRowMatches = rowsOf(pool3, 2)
    .filter(isQualified)
    .sort((a, b) => b.matches - a.matches || byTieBreak(a, b));
  // Candidates = the first two grid cards, then the best title match anywhere,
  // then every other qualifying card in the first two rows — deduped by tile
  // identity. The head is unchanged, so which card is opened FIRST is exactly
  // what it was; the extra cards are only reached when the caller has budget
  // left. search() merges their seller clusters by domain, so an overlapping
  // seller is never double-counted.
  const candidateCards: RankedCard[] = [];
  for (const candidate of [...firstTwoByPosition, bestTitleMatch, ...twoRowMatches]) {
    if (candidate && !candidateCards.includes(candidate)) candidateCards.push(candidate);
  }
  if (!candidateCards.length) {
    for (const candidate of codeMatched.length ? codeMatched.slice().sort(byTieBreak) : scoreTied) {
      if (!candidateCards.includes(candidate)) candidateCards.push(candidate);
    }
  }
  const best =
    candidateCards[
      Math.min(Math.max(0, Number(candidateIndex) || 0), Math.max(0, candidateCards.length - 1))
    ] || null;
  const tieCount = trustFirstTile ? 1 : scoreTied.length;
  // The word-overlap floor guards the fallback ranking, but the first two cards
  // are trusted by position (Google's own ranking is the identity proof), so
  // they skip it — exactly like an exact style-code match. Otherwise the generic
  // top card ("Nike Men's KD19 Basketball Shoes") would be rejected for wording.
  const bestIsPositional = firstTwoByPosition.includes(best);
  if (
    !best ||
    (!best.codeMatch && !trustFirstTile && !bestIsPositional && best.matches < minimumMatches)
  ) {
    return {
      clicked: false,
      bestTitle: best?.heading || '',
      score: best?.score || 0,
      identityMatches: best?.identityMatches || 0,
      genericMatches: best?.genericMatches || 0,
      tieCount,
      candidateCount: candidateCards.length,
      priorityWindow: firstTwoByPosition.length ? 2 : firstFiveQualified.length ? 5 : 0,
      organicTiles: organic.length,
      totalTiles: detected.length,
    };
  }

  const isGoogleProductLink = (href: string) => {
    try {
      const url = new URL(href, location.href);
      if (!/(^|\.)google\.com$/.test(url.hostname) || /^\/(aclk|url)/.test(url.pathname))
        return false;
      // A result card can contain Google navigation links (notably the Videos
      // tab). They are Google URLs too, but are not a product viewer. The URL
      // fallback must be limited to Google's actual Shopping-product shapes.
      if (
        /\b(?:video|videos|watch|youtube)\b/i.test(
          `${url.pathname} ${url.searchParams.get('tbm') || ''} ${url.searchParams.get('udm') || ''}`,
        )
      )
        return false;
      return (
        /\/shopping\/product/i.test(url.pathname) ||
        url.searchParams.has('prds') ||
        url.searchParams.has('pid')
      );
    } catch {
      return false;
    }
  };
  const productLink = [...best.tile.querySelectorAll<HTMLElement>('a[href]')].find((anchor) =>
    isGoogleProductLink(anchor.getAttribute('href') || ''),
  );
  const productUrl = productLink
    ? new URL(productLink.getAttribute('href') ?? '', location.href).href
    : null;

  // The .ropLT wrapper often has no layout box of its own — click a child that
  // actually renders (heading, image, or the largest visible descendant).
  const clickTarget = (() => {
    const rect = best.tile.getBoundingClientRect();
    if (rect.width > 8 && rect.height > 8) return best.tile;
    const kids = [
      best.tile.querySelector<HTMLElement>('[role="heading"]'),
      best.tile.querySelector<HTMLElement>('img'),
      ...best.tile.querySelectorAll<HTMLElement>('a, div'),
    ].filter((el): el is HTMLElement => Boolean(el));
    return (
      kids
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(
          ({ r }) => r.width > 8 && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight,
        )
        .sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0]?.el || best.tile
    );
  })();
  const rect = clickTarget.getBoundingClientRect();
  // Google currently accepts this page-level activation in layouts where a
  // DevTools pointer click on a background tab is ignored. The caller verifies
  // the panel DOM afterward and uses the real-pointer path only as fallback.
  if (activate) clickTarget.click();

  return {
    clicked: true,
    productUrl,
    point: {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + Math.min(rect.height / 2, 100)),
    },
    bestTitle: best.heading,
    score: Math.round(best.score * 100) / 100,
    identityMatches: best.identityMatches,
    genericMatches: best.genericMatches,
    tieIndex: Math.min(
      Math.max(0, Number(candidateIndex) || 0),
      Math.max(0, candidateCards.length - 1),
    ),
    tieCount,
    candidateCount: candidateCards.length,
    priorityWindow: firstTwoByPosition.length ? 2 : firstFiveQualified.length ? 5 : 0,
    tiedTitles: candidateCards.slice(0, 6).map((candidate) => candidate.heading),
    twoRowMatches: twoRowMatches.length,
    organicTiles: organic.length,
  };
}

// A dispatched pointer event is not proof that Google changed views. The
// selected product viewer has this semantic seller-grid marker; use it as the
// actual success condition before attempting to read merchant offers.
export function selectedGoogleProductPanelState() {
  const sellerGrids = [
    ...document.querySelectorAll<HTMLElement>('[data-attrid="organic_offers_grid"]'),
  ];
  const sellerRows = sellerGrids.reduce(
    (count, grid) => count + grid.querySelectorAll<HTMLElement>('[role="listitem"]').length,
    0,
  );
  const controls = [...document.querySelectorAll<HTMLElement>('button, [role="button"], a[href]')];
  const hasMoreStores = controls.some((element) =>
    /(?:more stores|all stores|other stores|compare prices)/i.test(
      (
        element.innerText ||
        element.textContent ||
        element.getAttribute('aria-label') ||
        ''
      ).replace(/\s+/g, ' '),
    ),
  );
  // Google sometimes opens a product card that carries no seller detail at all —
  // the panel reads "Details aren't available for this product". That is a dead
  // card, not a slow-loading one, so the caller should stop waiting and move to
  // the next-best tile instead of returning a lone source row.
  const noDetail = /details\s+aren.?t\s+available\s+for\s+this\s+product/i.test(
    (document.body?.innerText || '').replace(/\s+/g, ' '),
  );
  return {
    opened: Boolean(sellerGrids.length || hasMoreStores),
    sellerGrids: sellerGrids.length,
    sellerRows,
    hasMoreStores,
    noDetail,
    url: location.href,
  };
}

// Runs after a product card is opened. Merchant cards live in the right-hand
// product panel and expose direct seller URLs plus price data. Those cards are
// Google's same-product cluster, so they should be returned as-is rather than
// treated as unrelated search results and title-matched a second time.
export function extractGoogleMerchantPanelOffers({ allowExpandedOverlay = false } = {}) {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const hostOf = (href: string) => {
    try {
      return new URL(href, location.href).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const merchantUrlOf = (href: string) => {
    try {
      const url = new URL(href, location.href);
      if (
        /^https?:$/.test(url.protocol) &&
        !/(^|\.)google\.com$/.test(url.hostname) &&
        !/(^|\.)gstatic\.com$/.test(url.hostname) &&
        !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
          url.hostname,
        )
      )
        return url.href;
      // Google commonly wraps merchant destinations in /aclk or /url. The
      // destination is still a first-party panel offer; unwrap it instead of
      // mistaking the Google redirect for an unusable link.
      for (const key of ['adurl', 'url', 'q', 'u', 'dest']) {
        const candidate = url.searchParams.get(key);
        if (!candidate) continue;
        const destination = new URL(candidate, location.href);
        if (
          /^https?:$/.test(destination.protocol) &&
          !/(^|\.)google\.com$/.test(destination.hostname) &&
          !/(^|\.)gstatic\.com$/.test(destination.hostname) &&
          !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
            destination.hostname,
          )
        )
          return destination.href;
      }
      return null;
    } catch {
      return null;
    }
  };
  const centsFrom = (text: string | null | undefined) => {
    const match = String(text || '').match(/\$\s?([\d,]+(?:\.\d{2})?)/);
    if (!match) return null;
    const amount = Number(match[1].replace(/,/g, ''));
    return Number.isFinite(amount) ? Math.round(amount * 100) : null;
  };
  const sideStart = window.innerWidth * 0.48;
  const offers = [];
  const seen = new Set();

  for (const link of [
    ...document.querySelectorAll<HTMLElement>(
      'a[href], [data-href], [data-url], [data-merchant-url], [data-dest]',
    ),
  ]) {
    const href =
      link.getAttribute('href') ||
      link.getAttribute('data-href') ||
      link.getAttribute('data-url') ||
      link.getAttribute('data-merchant-url') ||
      link.getAttribute('data-dest') ||
      '';
    const merchantUrl = merchantUrlOf(href);
    if (!merchantUrl) continue;
    let card = link;
    for (let depth = 0; depth < 6 && card.parentElement; depth += 1) {
      const rect = card.getBoundingClientRect();
      const text = clean(card.innerText || card.textContent);
      if (
        rect.left >= sideStart &&
        rect.width >= 120 &&
        text.length >= 10 &&
        text.length <= 1200 &&
        centsFrom(text) != null
      )
        break;
      card = card.parentElement;
    }
    const rect = card.getBoundingClientRect();
    const text = clean(card.innerText || card.textContent);
    const priceCents = centsFrom(text);
    // Google normally keeps the seller list in the right detail panel. Some
    // layouts move it into an expanded dialog after "More stores"; permit that
    // specific surface too, but never harvest the unrelated product grid.
    const inExpandedDialog = allowExpandedOverlay && Boolean(card.closest('[role="dialog"]'));
    if ((rect.left < sideStart && !inExpandedDialog) || !priceCents) continue;
    const url = merchantUrl;
    const key = `${hostOf(url)}|${priceCents}|${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lines = String(card.innerText || card.textContent || '')
      .split(/\n+/)
      .map(clean)
      .filter(Boolean);
    const heading = clean(card.querySelector<HTMLElement>('[role="heading"]')?.textContent);
    const seller =
      lines.find(
        (line) =>
          line !== heading &&
          line.length <= 90 &&
          !/\$|in stock|delivery|returns|usually|try it on|try on|add to (?:cart|bag)|buy on google|visit (?:site|store)|shop now|^(?:best price|most popular|nearby|also nearby|top quality|on sale|lowest price|best value|great price|popular|sponsored|price drop|deal of the day|free delivery|top rated)$/i.test(
            line,
          ),
      ) || hostOf(url);
    offers.push({
      title:
        heading ||
        lines.find((line) => !line.startsWith('$') && line.length > 12) ||
        clean(document.querySelector<HTMLElement>('h1')?.textContent) ||
        'Google Shopping listing',
      url,
      domain: hostOf(url),
      seller,
      priceCents,
      attributes: {},
    });
  }
  return {
    offers,
    diagnostics: {
      sidePanelDirectLinks: offers.length,
      viewportWidth: window.innerWidth,
    },
  };
}

// Google's selected product viewer has a stable semantic marker even when its
// surrounding layout/classes change: `organic_offers_grid`. Its list items are
// precisely the seller preview for the product the shopper selected — not the
// search result cards around it. Read that surface without any viewport/rect
// assumptions so it works in the extension's background tab too.
export function extractGoogleSelectedProductOffers() {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const merchantUrlOf = (href: string) => {
    try {
      const source = new URL(href, location.href);
      if (
        /^https?:$/.test(source.protocol) &&
        !/(^|\.)google\.com$/.test(source.hostname) &&
        !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
          source.hostname,
        )
      )
        return source.href;
      for (const key of ['adurl', 'url', 'q', 'u', 'dest']) {
        const raw = source.searchParams.get(key);
        if (!raw) continue;
        const destination = new URL(raw, location.href);
        if (
          /^https?:$/.test(destination.protocol) &&
          !/(^|\.)google\.com$/.test(destination.hostname) &&
          !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
            destination.hostname,
          )
        )
          return destination.href;
      }
    } catch {
      /* ignored */
    }
    return null;
  };
  const centsFrom = (text: string | null | undefined) => {
    const match = String(text || '').match(/\$\s?([\d,]+(?:\.\d{2})?)/);
    if (!match) return null;
    const amount = Number(match[1].replace(/,/g, ''));
    return Number.isFinite(amount) ? Math.round(amount * 100) : null;
  };
  const roots = [...document.querySelectorAll<HTMLElement>('[data-attrid="organic_offers_grid"]')];
  const seen = new Set();
  const offers = [];
  for (const root of roots) {
    for (const row of root.querySelectorAll<HTMLElement>('[role="listitem"]')) {
      const text = clean(row.innerText || row.textContent);
      const priceCents = centsFrom(text);
      const merchantUrl = [
        ...row.querySelectorAll<HTMLElement>(
          'a[href], [data-href], [data-url], [data-merchant-url], [data-dest]',
        ),
      ]
        .map((link) =>
          merchantUrlOf(
            link.getAttribute('href') ||
              link.getAttribute('data-href') ||
              link.getAttribute('data-url') ||
              link.getAttribute('data-merchant-url') ||
              link.getAttribute('data-dest') ||
              '',
          ),
        )
        .find(Boolean);
      if (!merchantUrl || !priceCents) continue;
      const domain = new URL(merchantUrl).hostname.replace(/^www\./, '');
      const key = `${merchantUrl}|${priceCents}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lines = String(row.innerText || row.textContent || '')
        .split(/\n+/)
        .map(clean)
        .filter(Boolean);
      const seller =
        lines.find(
          (line) =>
            line.length <= 100 &&
            !/\$|in stock|out of stock|backordered|pre-order|delivery|returns|sponsored|try it on|try on|add to (?:cart|bag)|buy on google|visit (?:site|store)|shop now|^(?:best price|most popular|nearby|also nearby|top quality|on sale|lowest price|best value|great price|popular|sponsored|price drop|deal of the day|free delivery|top rated)$/i.test(
              line,
            ),
        ) || domain;
      offers.push({
        title:
          lines.find((line) => line.length > 16 && !line.startsWith('$')) ||
          'Google Shopping listing',
        url: merchantUrl,
        domain,
        seller,
        priceCents,
        attributes: {},
      });
    }
  }
  return {
    offers,
    diagnostics: { selectedProductSellerRows: offers.length, selectedProductGrids: roots.length },
  };
}

// Once the shopper presses Google's "More stores" control, the authoritative
// same-product seller cluster is rendered as a list of seller rows. Read those
// rows directly. This is deliberately narrower than the generic panel reader:
// it never sees the search grid, so a Mercurial Academy/Pro sibling cannot be
// mixed in simply because it appeared in the original search results.
export function extractGoogleAllStoresOffers() {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const hostOf = (href: string) => {
    try {
      return new URL(href, location.href).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const merchantUrlOf = (href: string) => {
    try {
      const source = new URL(href, location.href);
      if (
        /^https?:$/.test(source.protocol) &&
        !/(^|\.)google\.com$/.test(source.hostname) &&
        !/(^|\.)gstatic\.com$/.test(source.hostname) &&
        !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
          source.hostname,
        )
      )
        return source.href;
      for (const key of ['adurl', 'url', 'q', 'u', 'dest']) {
        const raw = source.searchParams.get(key);
        if (!raw) continue;
        const destination = new URL(raw, location.href);
        if (
          /^https?:$/.test(destination.protocol) &&
          !/(^|\.)google\.com$/.test(destination.hostname) &&
          !/(^|\.)gstatic\.com$/.test(destination.hostname) &&
          !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
            destination.hostname,
          )
        )
          return destination.href;
      }
    } catch {
      /* ignore malformed Google links */
    }
    return null;
  };
  const centsFrom = (text: string | null | undefined) => {
    const match = String(text || '').match(/\$\s?([\d,]+(?:\.\d{2})?)/);
    if (!match) return null;
    const amount = Number(match[1].replace(/,/g, ''));
    return Number.isFinite(amount) ? Math.round(amount * 100) : null;
  };
  const sideStart = window.innerWidth * 0.48;
  const offers = [];
  const seen = new Set();

  for (const row of document.querySelectorAll<HTMLElement>('[role="listitem"]')) {
    const list = row.closest('[role="list"]');
    const rowRect = row.getBoundingClientRect();
    const listRect = list?.getBoundingClientRect();
    // Google Shopping's seller cluster is a right-side list (or an expanded
    // seller dialog). Product-grid cards elsewhere on the page are excluded.
    const inSellerSurface =
      rowRect.left >= sideStart ||
      (listRect && listRect.left >= sideStart) ||
      Boolean(row.closest('[role="dialog"]'));
    if (!inSellerSurface || rowRect.width < 160 || rowRect.height < 40) continue;

    const text = clean(row.innerText || row.textContent);
    const priceCents = centsFrom(text);
    if (!priceCents) continue;
    const merchantLink = [
      ...row.querySelectorAll<HTMLElement>(
        'a[href], [data-href], [data-url], [data-merchant-url], [data-dest]',
      ),
    ]
      .map((link) =>
        merchantUrlOf(
          link.getAttribute('href') ||
            link.getAttribute('data-href') ||
            link.getAttribute('data-url') ||
            link.getAttribute('data-merchant-url') ||
            link.getAttribute('data-dest') ||
            '',
        ),
      )
      .find(Boolean);
    if (!merchantLink) continue;

    const domain = hostOf(merchantLink);
    const key = `${merchantLink}|${priceCents}`;
    if (!domain || seen.has(key)) continue;
    seen.add(key);
    const lines = String(row.innerText || row.textContent || '')
      .split(/\n+/)
      .map(clean)
      .filter(Boolean);
    const seller =
      lines.find(
        (line) =>
          line.length <= 100 &&
          !/\$|in stock|out of stock|backordered|pre-order|delivery|returns|try it on|try on|add to (?:cart|bag)|buy on google|visit (?:site|store)|shop now|^(?:best price|most popular|nearby|also nearby|top quality|on sale|lowest price|best value|great price|popular|sponsored|price drop|deal of the day|free delivery|top rated)$/i.test(
            line,
          ),
      ) || domain;
    offers.push({
      // The product identity comes from the product viewer that opened this
      // exact seller list. The caller groups these offers without re-matching
      // their often abbreviated retailer titles.
      title:
        lines.find((line) => line.length > 16 && !line.startsWith('$')) ||
        'Google Shopping listing',
      url: merchantLink,
      domain,
      seller,
      priceCents,
      attributes: {},
    });
  }
  return {
    offers,
    diagnostics: { allStoresRows: offers.length, viewportWidth: window.innerWidth },
  };
}

// Google virtualizes long seller lists: only the rows near the panel's scroll
// position exist in the DOM. Advance every likely seller-list scroller; the
// service worker reads before each advance and merges every rendered batch.
// This must be self-contained because it runs inside the Google page.
export function advanceGoogleMerchantPanel() {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const sideStart = window.innerWidth * 0.48;
  const merchantUrlOf = (href: string) => {
    try {
      const url = new URL(href, location.href);
      if (
        /^https?:$/.test(url.protocol) &&
        !/(^|\.)google\.com$/.test(url.hostname) &&
        !/(^|\.)gstatic\.com$/.test(url.hostname) &&
        !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
          url.hostname,
        )
      )
        return url.href;
      for (const key of ['adurl', 'url', 'q', 'u']) {
        const candidate = url.searchParams.get(key);
        if (!candidate) continue;
        const destination = new URL(candidate, location.href);
        if (
          /^https?:$/.test(destination.protocol) &&
          !/(^|\.)google\.com$/.test(destination.hostname) &&
          !/(^|\.)gstatic\.com$/.test(destination.hostname) &&
          !/(^|\.)(?:youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.watch|fbcdn\.net|tiktok\.com|vimeo\.com|dailymotion\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|reddit\.com|threads\.net|twitch\.tv)$/.test(
            destination.hostname,
          )
        )
          return destination.href;
      }
    } catch {
      /* ignored */
    }
    return null;
  };
  const candidates = [];
  const seen = new Set();
  // Walk *upward* from actual merchant links. This is both far faster than
  // scanning every Google div and identifies the list's nearest scroll owner.
  for (const link of document.querySelectorAll<HTMLElement>('a[href], [data-href]')) {
    if (!merchantUrlOf(link.getAttribute('href') || link.getAttribute('data-href') || '')) continue;
    let element = link.parentElement;
    for (let depth = 0; depth < 10 && element; depth += 1, element = element.parentElement) {
      if (seen.has(element) || element === document.body || element === document.documentElement)
        continue;
      seen.add(element);
      const rect = element.getBoundingClientRect();
      const scrollable = element.scrollHeight - element.clientHeight > 80;
      const visible =
        rect.width >= 220 && rect.height >= 140 && rect.bottom > 0 && rect.top < window.innerHeight;
      if (!scrollable || !visible) continue;
      const inSellerSurface =
        rect.left >= sideStart ||
        element.matches('[role="dialog"]') ||
        Boolean(element.closest('[role="dialog"]'));
      if (!inSellerSurface) continue;
      const text = clean(element.innerText || element.textContent);
      if (!/\$\s?[\d,]+(?:\.\d{2})?/.test(text)) continue;
      candidates.push({ element, rect, depth });
    }
  }
  // Nested scroll wrappers are common. Scroll only the best non-duplicate
  // surfaces, otherwise parent and child movement can cancel each other out.
  candidates.sort((a, b) => a.depth - b.depth || a.rect.height - b.rect.height);
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (
      selected.some(
        (entry) =>
          entry.element.contains(candidate.element) || candidate.element.contains(entry.element),
      )
    )
      continue;
    selected.push(candidate);
    if (selected.length === 3) break;
  }

  const containers = selected.map(({ element }) => {
    const max = Math.max(0, element.scrollHeight - element.clientHeight);
    const before = Math.round(element.scrollTop);
    const next = Math.min(max, before + Math.max(160, Math.floor(element.clientHeight * 0.82)));
    if (next > before) {
      element.scrollTop = next;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
    return { before, after: Math.round(element.scrollTop), max: Math.round(max) };
  });
  return {
    scroll: {
      containers: containers.length,
      moved: containers.some((entry) => entry.after > entry.before),
      atBottom: containers.length > 0 && containers.every((entry) => entry.after >= entry.max - 2),
    },
  };
}

// A selected Shopping product exposes only a small seller preview at first.
// The complete, authoritative seller cluster is behind Google's "More stores"
// action. Locate the actionable control (not a containing panel with the same
// words) so Chrome can dispatch a real user-equivalent pointer click to it.
export function findGoogleMoreStoresControl(activate = false) {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const isVideoNavigation = (element: HTMLElement) => {
    const text = clean(
      [
        element.innerText,
        element.textContent,
        element.getAttribute('aria-label'),
        element.getAttribute('title'),
        element.getAttribute('href'),
        element.getAttribute('data-href'),
      ]
        .filter(Boolean)
        .join(' '),
    );
    if (/\b(?:video|videos|watch|youtube|shorts|reels)\b/i.test(text)) return true;
    try {
      const href = element.getAttribute('href') || element.getAttribute('data-href') || '';
      const url = new URL(href, location.href);
      return /\b(?:vid|video|videos)\b/i.test(
        `${url.pathname} ${url.searchParams.get('tbm') || ''} ${url.searchParams.get('udm') || ''}`,
      );
    } catch {
      return false;
    }
  };
  const controls = [
    ...document.querySelectorAll<HTMLElement>('button, [role="button"], a[href], [data-href]'),
  ];
  const candidates = controls.filter((element) => {
    if (isVideoNavigation(element)) return false;
    const label = clean(
      element.innerText || element.textContent || element.getAttribute('aria-label'),
    );
    // Google experiments with the wording: "More stores", "See all stores",
    // and "Compare prices from N stores" all lead to the same seller cluster.
    return /(?:more stores|all stores|other stores|(?:view|see|show) (?:all |more )?(?:stores|offers|sellers)|compare prices(?: from| at)?|\d+\+? stores|all sellers|buying options)/i.test(
      label,
    );
  });
  // Prefer the exact seller actions. A broader label remains a fallback only
  // after every Video/Watch control has been removed above.
  const control = candidates.sort((a, b) => {
    const score = (element: HTMLElement) => {
      const label = clean(
        element.innerText || element.textContent || element.getAttribute('aria-label'),
      );
      if (/^(?:more|all|other) stores$/i.test(label)) return 3;
      if (/(?:compare prices|all sellers|buying options)/i.test(label)) return 2;
      return 1;
    };
    return score(b) - score(a);
  })[0];
  if (!control) return { found: false, url: location.href };
  // The seller control is commonly below the fold in the narrow product panel.
  // scrollIntoView also scrolls its nearest panel scroller, not only the page,
  // so the debugger click below lands on the actual control.
  control.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
  const rect = control.getBoundingClientRect();
  if (activate) control.click();
  return {
    found: true,
    invoked: activate,
    label: clean(control.innerText || control.textContent).slice(0, 120),
    point: {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
    },
    url: location.href,
  };
}

// The Google product viewer has its own nested scroll area. Before its seller
// rows (and the "More stores" control) exist in the visible DOM, advance that
// panel just like a shopper would. This is intentionally separate from the
// merchant-list scroller used after the seller sheet has opened.
export function revealGoogleProductSellerPanel() {
  const sideStart = window.innerWidth * 0.48;
  const isScrollable = (element: HTMLElement | null | undefined) =>
    Boolean(element && element.scrollHeight - element.clientHeight >= 80);
  // Semantic-first: the selected product's seller list carries the stable
  // `organic_offers_grid` attribute regardless of Google's wording/class
  // experiments (or the page language). Scroll its nearest scrollable ancestor
  // before falling back to the English text heuristic below — this hardens the
  // US reader against Google's frequent layout churn as much as it helps abroad.
  const semanticPanel = (() => {
    const grid = document.querySelector<HTMLElement>('[data-attrid="organic_offers_grid"]');
    let element = grid?.parentElement || null;
    for (let depth = 0; element && depth < 8; depth += 1, element = element.parentElement) {
      if (isScrollable(element)) return element;
    }
    return null;
  })();
  const candidates = semanticPanel
    ? [{ element: semanticPanel, rect: semanticPanel.getBoundingClientRect() }]
    : [...document.querySelectorAll<HTMLElement>('div, [role="dialog"], [role="main"]')]
        .map((element) => ({ element, rect: element.getBoundingClientRect() }))
        .filter(({ element, rect }) => {
          // A `rect.right` check also admits broad center-page wrappers. Scrolling
          // one of those changes the search grid, not the product-detail panel
          // where Google puts "More stores". The actual detail surface starts in
          // the right half of the viewport.
          if (
            rect.width < 220 ||
            rect.height < 140 ||
            rect.left < sideStart ||
            rect.bottom <= 0 ||
            rect.top >= window.innerHeight
          )
            return false;
          if (element.scrollHeight - element.clientHeight < 80) return false;
          const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ');
          return /(?:size|delivery|returns|stores|seller|price)/i.test(text);
        })
        // The narrowest eligible element is normally Google's right product panel,
        // not the full results-page scroller.
        .sort((a, b) => a.rect.width - b.rect.width || b.rect.height - a.rect.height);
  const panel = candidates[0]?.element;
  if (!panel) return { moved: false, containers: 0 };
  const before = Math.round(panel.scrollTop);
  const max = Math.max(0, panel.scrollHeight - panel.clientHeight);
  panel.scrollTop = Math.min(max, before + Math.max(260, Math.floor(panel.clientHeight * 0.92)));
  panel.dispatchEvent(new Event('scroll', { bubbles: true }));
  return {
    moved: panel.scrollTop > before,
    containers: 1,
    before,
    after: Math.round(panel.scrollTop),
    max: Math.round(max),
  };
}

// Close the open product viewer and get back to the results grid — WITHOUT a
// page load.
//
// This is what makes reading several cards cost one `google.com/search` instead
// of one per card. The grid is already in the document; the viewer is an
// overlay over it, and the cards are opened by clicking. Reloading the same
// query once per card was pure waste, and repeating an identical search several
// times in quick succession is exactly the pattern that gets a session
// challenged.
export function closeGoogleProductViewer() {
  const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const labelOf = (el: HTMLElement) =>
    clean(el.getAttribute('aria-label') || el.innerText || el.textContent);
  const viewerOpen = () =>
    Boolean(document.querySelector('[data-attrid="organic_offers_grid"]')) ||
    [...document.querySelectorAll<HTMLElement>('button, [role="button"], a[href]')].some((el) =>
      /(?:more stores|all stores|other stores|compare prices)/i.test(labelOf(el)),
    );

  if (!viewerOpen()) return { closed: true, method: 'already-closed' };

  // 1. The panel's own close control. Restricted to the right-hand surface the
  //    viewer occupies, so a "Close" in a cookie banner is never clicked.
  const sideStart = window.innerWidth * 0.48;
  for (const control of document.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    if (!/^(?:close|dismiss|back)$/i.test(labelOf(control))) continue;
    const rect = control.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.left < sideStart) continue;
    control.click();
    if (!viewerOpen()) return { closed: true, method: 'close-button' };
  }

  // 2. Escape, which most overlay UIs honour.
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
  );
  if (!viewerOpen()) return { closed: true, method: 'escape' };

  // 3. Back. The viewer is opened with pushState, so this is a same-document
  //    navigation — no request. The caller polls for the grid either way.
  history.back();
  return { closed: false, method: 'history-back' };
}

// Is the results grid usable again — viewer gone, product tiles present?
// Deliberately cheap: this is polled, unlike extractGoogleShoppingTiles.
export function googleGridReadyState() {
  const viewerOpen = Boolean(document.querySelector('[data-attrid="organic_offers_grid"]'));
  const cards = document.querySelectorAll('[role="button"][aria-label*="Go to product viewer" i]');
  const priced = /\$\s?\d/.test(document.body?.innerText?.slice(0, 4000) || '');
  return { opened: !viewerOpen && (cards.length > 0 || priced), cards: cards.length, viewerOpen };
}
