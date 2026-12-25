import { useCallback, useEffect, useState } from 'react';
import { getPrefs, setPrefs } from '../../../../lib/storage';

/**
 * Whether Chrome still actually grants the reader's permission. It is declared
 * as a REQUIRED permission — Chrome does not permit `debugger` to be optional
 * (see docs/PERMISSIONS.md) — so this is normally true, and false only when an
 * enterprise policy has stripped it. The switch below controls a preference,
 * not this.
 */
const READER_PERMISSIONS: chrome.permissions.Permissions = { permissions: ['debugger'] };

export function Popup() {
  const [readerOn, setReaderOn] = useState<boolean | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const [prefs, granted] = await Promise.all([
          getPrefs(),
          chrome.permissions.contains(READER_PERMISSIONS),
        ]);
        setReaderOn(prefs.readerEnabled);
        setBlocked(!granted);
      } catch (error) {
        setReaderOn(false);
        setStatus(error instanceof Error ? error.message : 'Could not read your settings.');
      }
    })();
  }, []);

  const toggleReader = useCallback(() => {
    setBusy(true);
    setStatus('');
    void (async () => {
      try {
        const next = !readerOn;
        await setPrefs({ readerEnabled: next });
        setReaderOn(next);
      } catch (error) {
        // A switch that silently does nothing is worse than one that explains
        // itself. Never swallow this.
        setStatus(error instanceof Error ? error.message : 'Could not save that setting.');
      } finally {
        setBusy(false);
      }
    })();
  }, [readerOn]);

  const compareThisPage = useCallback(() => {
    setBusy(true);
    setStatus('');
    void (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id == null) {
          setStatus('Open a product page first.');
          setBusy(false);
          return;
        }
        chrome.runtime.sendMessage(
          { type: 'GHORAL_POPUP_COMPARE', tabId: tab.id },
          (response: { ok?: boolean; error?: string } | undefined) => {
            setBusy(false);
            if (chrome.runtime.lastError || !response?.ok) {
              setStatus(
                response?.error ||
                  chrome.runtime.lastError?.message ||
                  'Ghoral could not start on this page.',
              );
              return;
            }
            // The panel on the page owns the result from here.
            window.close();
          },
        );
      } catch (error) {
        setBusy(false);
        setStatus(error instanceof Error ? error.message : 'Ghoral could not start on this page.');
      }
    })();
  }, []);

  return (
    <>
      <div className="p-head">
        <img className="p-logo" src="/icon48.png" alt="" />
        <div className="p-title">Ghoral</div>
      </div>

      <div className="p-section">
        <div className="p-row">
          <div>
            <div className="p-label">Compare across sellers</div>
            <p className="p-help">
              Reads Google Shopping&rsquo;s seller list in your own browser session. Chrome shows a
              &ldquo;Ghoral started debugging this browser&rdquo; banner while a comparison runs —
              that is the only way an extension can read that list, and it stops the moment the
              comparison finishes. Leave this off and Ghoral never uses it.
            </p>
          </div>
          <button
            className="p-switch"
            role="switch"
            aria-checked={readerOn === true}
            aria-label="Compare across sellers"
            disabled={busy || readerOn === null || blocked}
            onClick={toggleReader}
          />
        </div>
        {blocked && (
          <p className="p-status">
            Chrome is not granting Ghoral the debugging permission this needs, which usually means
            an enterprise policy blocks it. Cross-seller comparison can&rsquo;t run.
          </p>
        )}
        {status && <p className="p-status">{status}</p>}
      </div>

      <div className="p-section">
        <button className="p-compare" disabled={busy} onClick={compareThisPage}>
          Compare this page
        </button>
        <p className="p-help">
          For a supported store whose product page the on-page mark didn&rsquo;t recognise. Ghoral
          runs on a curated list of apparel and footwear retailers — that list is also the extent of
          the permissions it asks for.
        </p>
      </div>

      <div className="p-foot">
        No account, no server. Prices are read from your own browser session and nothing about what
        you view leaves this machine.
      </div>
    </>
  );
}
