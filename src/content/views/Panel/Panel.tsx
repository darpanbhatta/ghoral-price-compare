import type { ComparisonResult, DetectedProduct } from '../../../core/types';
import { OfferRow } from '../OfferRow/OfferRow';
import { money } from '../shared/money';

/**
 * Every screen the panel can be in. Modelling it as one discriminated union is
 * what replaced the old `render(htmlString)` calls: each state renders from
 * data, so there is no HTML concatenation and nothing to escape by hand.
 */
export type PanelState =
  | { kind: 'collapsed' }
  | { kind: 'loading' }
  | { kind: 'failure'; message: string; canRetry: boolean }
  | { kind: 'noMatches'; product: DetectedProduct | null; result: ComparisonResult }
  | { kind: 'results'; product: DetectedProduct | null; result: ComparisonResult };

export interface PanelProps {
  state: PanelState;
  /** `chrome.runtime.getURL('icon48.png')`, resolved once by the mount. */
  iconUrl: string;
  onExpand: () => void;
  onCollapse: () => void;
  onClose: () => void;
  onRetry: () => void;
}

export function Panel({ state, iconUrl, onExpand, onCollapse, onClose, onRetry }: PanelProps) {
  if (state.kind === 'collapsed') {
    return (
      <button className="g-badge" onClick={onExpand}>
        <img src={iconUrl} className="g-badge-logo" alt="" />
        <span>Ghoral</span>
      </button>
    );
  }

  if (state.kind === 'loading') {
    return (
      <div className="g-card">
        <PanelHead iconUrl={iconUrl} />
        <div className="g-loading">
          <span className="g-spinner" aria-hidden="true" />
          <div>
            <strong>Finding the best deal</strong>
            <span>Comparing prices across sellers</span>
          </div>
        </div>
      </div>
    );
  }

  if (state.kind === 'failure') {
    return (
      <div className="g-card">
        <PanelHead iconUrl={iconUrl} title="Ghoral needs attention" onClose={onClose} />
        <div className="g-status">{state.message}</div>
        {state.canRetry && (
          <button className="g-track" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  }

  // A completed comparison should never silently disappear. Showing the exact
  // title we searched lets the shopper verify page extraction, while the
  // coverage line distinguishes a genuine no-match from a service failure.
  if (state.kind === 'noMatches') {
    return (
      <div className="g-card">
        <PanelHead iconUrl={iconUrl} onClose={onClose} />
        <div className="g-item">{state.product?.title || ''}</div>
        <div className="g-status">No matching offers found yet.</div>
        <div className="g-foot">
          <button className="g-track" onClick={onRetry}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <Results product={state.product} result={state.result} iconUrl={iconUrl} onClose={onCollapse} />
  );
}

function PanelHead({
  iconUrl,
  title = 'Ghoral',
  onClose,
}: {
  iconUrl: string;
  title?: string;
  onClose?: () => void;
}) {
  return (
    <div className="g-head">
      <img src={iconUrl} className="g-logo" alt="" />
      <div className="g-title">{title}</div>
      {onClose && (
        <button className="g-x" onClick={onClose} aria-label="Close">
          ×
        </button>
      )}
    </div>
  );
}

function Results({
  product,
  result,
  iconUrl,
  onClose,
}: {
  product: DetectedProduct | null;
  result: ComparisonResult;
  iconUrl: string;
  onClose: () => void;
}) {
  const groups = result.groups;
  const top = groups[0];
  // Show every seller any source found, not just the top six. The rows
  // container scrolls, and hiding matches is exactly what this tool exists
  // to prevent.
  const offers = top ? top.offers : [];
  const sourceDomain = product?.domain;

  // The seller you're already on vs. everyone else. "Best total" only means
  // something if we actually found other sellers to compare against.
  const srcOffer = offers.find((o) => o.seller.domain === sourceDomain);
  const sourceTotal = srcOffer?.priceCents ?? product?.priceCents ?? null;
  const competitors = offers.filter((o) => o.seller.domain !== sourceDomain);
  const bestComp = competitors[0];

  const src = result.sources;
  const blocked = src.filter((s) => s.status === 'error' || s.status === 'blocked');
  // "Answered" = returned products, whether or not any matched. A rendered
  // source reports found_no_match with zero surviving offers, so count it by
  // its status too — otherwise a store that clearly returned near-misses would
  // be lumped in with stores that genuinely carry nothing.
  const answered = src.filter((s) => s.offers > 0 || s.status === 'found_no_match');
  const empty = src.filter((s) => s.status === 'empty' || (s.status === 'ok' && !s.offers));

  return (
    <div className="g-card">
      <PanelHead iconUrl={iconUrl} onClose={onClose} />

      {!competitors.length && !src.length ? (
        // Google opened the exact product and its seller cluster held only this
        // page — a genuine "only listing", not a failed search. Say so plainly.
        // (The store-by-store branch below would read "0 stores answered…" here
        // and look broken — that was the inconsistency.)
        <div className="g-save g-save-none">
          This looks like the only listing we found for this item.
        </div>
      ) : !competitors.length ? (
        // Say WHY, per store, instead of a dead end. "No offers" hides three very
        // different failures — a store that was blocked, one that answered with
        // nothing, and one that returned products that didn't match this item.
        <>
          <div className="g-save g-save-none">No match at other stores yet</div>
          <div className="g-local-hint" style={{ padding: '6px 14px 0' }}>
            {blocked.length >= Math.max(2, Math.ceil(src.length / 2))
              ? `${blocked.length} of ${src.length} stores were blocked before they could answer — an ad-blocker (uBlock Origin) is the usual cause. Allow these sites and reload.`
              : answered.length
                ? `${answered
                    .map((s) => s.name || s.source)
                    .slice(0, 4)
                    .join(', ')} answered but carried nothing matching this exact item.`
                : `${empty.length} stores answered with no results for “${result.query || product?.title || ''}”.`}
          </div>
        </>
      ) : sourceTotal && bestComp?.priceCents != null && bestComp.priceCents < sourceTotal ? (
        <div className="g-save">
          Save {money(sourceTotal - bestComp.priceCents)} at {bestComp.seller.name}
        </div>
      ) : (
        <div className="g-save g-save-none">
          This page has the lowest listed price across {competitors.length + 1} sellers.
        </div>
      )}

      <div className="g-item">{top ? top.item.title : product?.title || ''}</div>

      <div className="g-rows">
        {offers.length ? (
          offers.map((offer, i) => (
            <OfferRow
              key={offer.offerId ?? `${offer.seller.slug}:${i}`}
              offer={offer}
              isBest={i === 0}
              isSource={offer.seller.domain === sourceDomain}
            />
          ))
        ) : (
          <div className="g-empty">No other sellers found for this item yet.</div>
        )}
      </div>
    </div>
  );
}
