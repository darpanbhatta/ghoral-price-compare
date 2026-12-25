// A product page on a manufacturer’s own domain is authoritative about brand
// even when that retailer omits `brand` from its JSON-LD. Keep this narrow:
// marketplaces and multi-brand stores (Nordstrom, Urban Outfitters, ASOS…) are
// deliberately NOT inferred here — only own-label brands whose store sells only
// their own goods, so the domain proves the brand.
const SOURCE_MANUFACTURER_BRANDS: Record<string, string> = {
  'nike.com': 'Nike',
  'adidas.com': 'adidas',
  'puma.com': 'PUMA',
  'reebok.com': 'Reebok',
  'newbalance.com': 'New Balance',
  'asics.com': 'ASICS',
  'converse.com': 'Converse',
  'vans.com': 'Vans',
  // Vertical fast-fashion / own-label apparel: their PDPs often ship a generic
  // garment title ("Oversized Hoodie") with no brand token, so the brand has to
  // come from the domain to anchor cross-seller matching.
  'hm.com': 'H&M',
  'zara.com': 'Zara',
  'uniqlo.com': 'Uniqlo',
  'shein.com': 'SHEIN',
  'mango.com': 'Mango',
  'forever21.com': 'Forever 21',
  'bershka.com': 'Bershka',
  'pullandbear.com': 'Pull&Bear',
  'stradivarius.com': 'Stradivarius',
  'massimodutti.com': 'Massimo Dutti',
  'cos.com': 'COS',
  'cosstores.com': 'COS',
  'fashionnova.com': 'Fashion Nova',
  'boohoo.com': 'Boohoo',
  'prettylittlething.com': 'PrettyLittleThing',
  'brandymelville.com': 'Brandy Melville',
  'brandymelvilleusa.com': 'Brandy Melville',
  'hollisterco.com': 'Hollister',
  'abercrombie.com': 'Abercrombie & Fitch',
  'superdry.com': 'Superdry',
};

export function manufacturerBrandForDomain(domain?: string | null): string | undefined {
  const host = String(domain || '')
    .toLowerCase()
    .replace(/^www\./, '');
  return Object.entries(SOURCE_MANUFACTURER_BRANDS).find(
    ([source]) => host === source || host.endsWith(`.${source}`),
  )?.[1];
}

// The retailer's own product number, read from a PDP URL, used ONLY to bias
// Google toward the exact card (never as a match/reject key). Requires 6–14
// digits so a year (4) or size (1–2) is never taken for a product id, and picks
// the LAST such run because a PDP puts its id at/near the end of the path
// ("productpage.1294765016.html", "…-p12345678.html").
export function extractUrlProductCode(url?: string | null): string | null {
  try {
    const runs = new URL(String(url)).pathname.match(/\d{6,14}/g);
    return runs ? runs[runs.length - 1] : null;
  } catch {
    return null;
  }
}
