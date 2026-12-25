import { useState } from 'react';

export interface DeerButtonProps {
  /** `chrome.runtime.getURL('logo-deer.png')`, or '' when it cannot resolve. */
  logoUrl: string;
  /**
   * Starts the comparison. Resolves with an error message to show beside the
   * button, or null when the panel has taken over.
   */
  onCompare: () => Promise<string | null>;
}

/**
 * The on-page mark. It deliberately does not scrape anything — pressing it is
 * what starts a comparison, and the panel owns everything after that.
 */
export function DeerButton({ logoUrl, onCompare }: DeerButtonProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const handleClick = () => {
    setBusy(true);
    setStatus('Comparing this item…');
    void onCompare().then((error) => {
      setBusy(false);
      // The comparison panel now owns the loading/result UI and runs on its own
      // (much longer) timeline. Return the button to idle immediately rather
      // than showing a fixed status that has no relation to how long the
      // compare actually takes.
      setStatus(error ?? '');
      if (error) setTimeout(() => setStatus(''), 4000);
    });
  };

  return (
    <div className="gl-wrap">
      <button
        className={busy ? 'busy' : undefined}
        disabled={busy}
        onClick={handleClick}
        title="Compare this product with Ghoral"
        aria-label="Compare this product with Ghoral"
      >
        {logoUrl ? <img src={logoUrl} alt="Ghoral" /> : <span style={{ fontSize: 26 }}>✦</span>}
      </button>
      <span className={`gl-status${status ? ' show' : ''}`}>{status}</span>
    </div>
  );
}
