// Reading Google's seller cluster off the NETWORK rather than the DOM.
//
// The panel Google renders is virtualized and its markup changes between
// accounts and experiments, so scraping it is a losing game. The response body
// behind it is obfuscated JSON, but the parts we need — direct merchant URLs
// (or Google redirects wrapping ?adurl=/?url=) and prices — survive as text.

import { GSHOP_DEBUG, isBlockedLinkDomain } from './constants';
import type { GoogleTile } from './types';

/** One captured response body, as collected by the reader's CDP listener. */
export interface CapturedBody {
  url: string;
  text: string;
  len: number;
}

export interface NetCaptureState {
  phase: 'search' | 'detail';
  candidates: Map<string, string>;
  finished: Set<string>;
  drained: Set<string>;
  bodies: CapturedBody[];
}

export interface NetCaptureSummary {
  phase: string;
  responses: number;
  promotedOffers?: number;
  urls?: string[];
  merchantHosts?: string[];
  sample?: string;
}

// When a product's seller cluster opens, Google fetches it over the wire. Rather
// than scrape a virtualized, layout-dependent panel, we read that RESPONSE BODY
// straight off the network (Chrome DevTools Protocol) — the robust, layout-proof
// path, the same one the store adapters use for Algolia/Constructor. Google's
// bodies are obfuscated JSON, but the merchant destinations (direct URLs, or
// google redirects wrapping ?adurl=/?url=) and prices are recoverable as text.
export function unwrapMerchantUrl(raw: string): { url: string; host: string } | null {
  let url = String(raw || '')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&')
    .replace(/\\\//g, '/')
    .replace(/\\"/g, '"');
  try {
    const u = new URL(url);
    if (/(^|\.)(google|gstatic|googleusercontent|ggpht)\.com$/.test(u.hostname)) {
      for (const key of ['adurl', 'url', 'q', 'u', 'dest']) {
        const w = u.searchParams.get(key);
        if (w && /^https?:/.test(w)) {
          url = w;
          break;
        }
      }
    }
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (
      /(^|\.)(google|gstatic|googleusercontent|ggpht|schema|w3|youtube|blogger|googleapis|doubleclick)\.(com|org)$/.test(
        host,
      )
    )
      return null;
    // Social / video platforms are never merchants — drop them from the network
    // path too, matching the DOM readers and tileToOffer.
    if (isBlockedLinkDomain(host)) return null;
    if (!host.includes('.')) return null;
    return { url, host };
  } catch {
    return null;
  }
}
export function extractOffersFromGoogleResponse(text: string): GoogleTile[] {
  const out: GoogleTile[] = [];
  const seen = new Set<string>();
  const urlRe = /https?:(?:\\\/\\\/|\/\/)[^\s"'\\<>]+/g;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text))) {
    const merchant = unwrapMerchantUrl(m[0]);
    if (!merchant) continue;
    if (seen.has(merchant.url)) continue;
    seen.add(merchant.url);
    // Nearest price within a small window around the URL (best-effort pairing).
    const window = text.slice(Math.max(0, m.index - 240), m.index + 240);
    const pm = window.match(/\$\s?(\d[\d,]*(?:\.\d{2})?)/);
    const priceCents = pm ? Math.round(Number(pm[1].replace(/,/g, '')) * 100) : null;
    out.push({
      title: '',
      url: merchant.url,
      domain: merchant.host,
      seller: merchant.host,
      priceCents,
      attributes: {},
      raw: { source: 'google_network' },
    });
  }
  return out;
}

// Compact description of what Google's network layer returned during a read, for
// the service-worker log. The `merchantHosts`/`urls`/`sample` fields re-parse
// every captured body, so they are gated behind GSHOP_DEBUG — the cheap counts
// are always included so a normal run still records how much was captured. This
// is what keeps the ~175ms collection loop from re-running the offer regex over
// every response body on every pass.
export function buildNetCapture(net: NetCaptureState, promotedOffers?: number): NetCaptureSummary {
  const base: NetCaptureSummary = { phase: net.phase, responses: net.bodies.length };
  if (promotedOffers != null) base.promotedOffers = promotedOffers;
  if (!GSHOP_DEBUG) return base;
  const biggest = [...net.bodies].sort((a, b) => b.len - a.len)[0];
  return {
    ...base,
    urls: net.bodies.map((b) => String(b.url || '').slice(0, 70)).slice(0, 6),
    merchantHosts: [
      ...new Set(
        net.bodies.flatMap((b) => extractOffersFromGoogleResponse(b.text).map((o) => o.domain)),
      ),
    ].slice(0, 15),
    sample: biggest
      ? `${String(biggest.url || '').slice(0, 60)} :: ${biggest.text.slice(0, 300)}`
      : '',
  };
}
