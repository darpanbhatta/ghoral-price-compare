// Shapes exchanged between the Google reader's parts.
//
// Two boundaries matter here and are worth naming precisely:
//   • what the injected page scripts hand BACK across chrome.scripting
//     (GoogleTile, ClickedCardReport, PanelState) — these cross a structured
//     clone, so they are plain data by construction;
//   • what the reader hands UP to the background worker (GoogleClusterResponse).
import type { Offer, ProductAttributes } from '../../core/types';

/** A product/merchant card read off the Google Shopping page. */
export interface GoogleTile {
  title: string;
  /** The DIRECT merchant product URL, not a Google `aclk` redirect. */
  url: string;
  domain: string;
  seller?: string;
  imageUrl?: string;
  priceCents: number | null;
  /** Google's own structured chips (gender, colorway, closure…). */
  attributes?: ProductAttributes | Record<string, string>;
  /** Provenance for diagnostics: which reader path produced this tile. */
  raw?: Record<string, unknown>;
}

/** DOM/selector counters the reader logs when a run comes back thin. */
export interface ReaderSelectorCounts {
  plaUnit: number;
  topPlaGroupInner: number;
  ropLT: number;
  productHeadings: number;
  productViewerCards: number;
  priceNodes: number;
  bodyChars: number;
  productCards: number;
  cardsWithDirectMerchantLinks: number;
  directLinks: number;
}

/** What `openBestGoogleShoppingProduct` reports about the card it chose. */
export interface ClickedCardReport {
  clicked: boolean;
  productUrl?: string | null;
  point?: { x: number; y: number };
  bestTitle: string;
  score: number;
  identityMatches: number;
  genericMatches: number;
  tieIndex?: number;
  tieCount: number;
  candidateCount: number;
  priorityWindow: number;
  tiedTitles?: string[];
  /** Qualifying cards found in the first two rows of the grid. */
  twoRowMatches?: number;
  organicTiles: number;
  totalTiles?: number;
}

/**
 * Free-form reader diagnostics. Deliberately loose: this is a debugging channel
 * that grows a field whenever a new Google layout has to be understood, and
 * nothing branches on its contents except the log line in `search`.
 */
export type ReaderDiagnostics = Record<string, unknown> & {
  title?: string;
  consent?: boolean;
  /** Google is challenging this session's traffic. */
  rateLimited?: boolean;
  currency?: string | null;
  selectorCounts?: ReaderSelectorCounts;
  clicked?: ClickedCardReport | null;
};

/** Outcome of one page read. `cluster` is the only one that yields offers. */
export type ReaderStatus =
  | 'cluster'
  | 'selected_empty'
  | 'empty'
  | 'blocked'
  /** Google served a CAPTCHA / "unusual traffic" page. Stop; do not retry. */
  | 'rate_limited'
  | 'unsupported'
  | 'region_unsupported';

export interface ReaderRun {
  status: ReaderStatus;
  tiles: GoogleTile[];
  diagnostics?: ReaderDiagnostics;
  reason?: string;
  /** Set only for `region_unsupported`: the currency Google served. */
  region?: string | null;
}

/** What the background worker consumes. */
export interface GoogleClusterResponse {
  offers: Offer[];
  status: ReaderStatus | 'ok';
  /** Google accepted the exact product identity, even if no seller was readable. */
  cluster: boolean;
  region: string | null;
  error: string | null;
  diagnostics?: ReaderDiagnostics;
  /** Served from the session cluster cache rather than a fresh read. */
  cached?: boolean;
}
