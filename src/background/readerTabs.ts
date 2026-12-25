// Two pieces of worker hygiene that have nothing to do with comparing prices,
// but everything to do with a comparison finishing cleanly.

import { GOOGLE_READER_TAB_STORAGE_KEY } from './constants';

/**
 * A comparison outlives Chrome's idle timeout for a service worker. Ping a
 * cheap extension API on a timer so the worker is not evicted mid-read, and
 * return the function that stops it.
 */
export function startWorkerKeepAlive(): () => void {
  const heartbeat = () => chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError);
  heartbeat();
  const timer = setInterval(heartbeat, 20_000);
  return () => clearInterval(timer);
}

// Recover only tabs that this reader recorded if Chrome evicts the worker
// mid-read. Normal Google tabs are never considered for cleanup.
export async function cleanupAbandonedGoogleReaderTabs(): Promise<void> {
  try {
    const stored = await chrome.storage.session.get(GOOGLE_READER_TAB_STORAGE_KEY);
    const tabIds = [
      ...new Set((stored[GOOGLE_READER_TAB_STORAGE_KEY] as number[] | undefined) ?? []),
    ].filter((tabId) => Number.isInteger(tabId));
    await Promise.all(
      tabIds.map(async (tabId) => {
        await chrome.debugger.detach({ tabId }).catch(() => undefined);
        await chrome.tabs.remove(tabId).catch(() => undefined);
      }),
    );
    await chrome.storage.session.remove(GOOGLE_READER_TAB_STORAGE_KEY);
  } catch (error) {
    console.warn('[ghoral] could not clean up a previous Google Shopping reader', error);
  }
}
