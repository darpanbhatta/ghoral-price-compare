// chrome.storage wrapper for the extension's local preferences. No account and
// no server — just the shopper's own settings, on their machine.

const PREFS_KEY = 'ghoral.prefs';

export interface Prefs {
  /**
   * Opt-in to the Google Shopping seller-cluster reader, which needs the
   * optional `debugger` permission. Off until the shopper turns it on from the
   * popup — see docs/PERMISSIONS.md.
   */
  readerEnabled: boolean;
  notifications: boolean;
}

const DEFAULTS: Prefs = { readerEnabled: false, notifications: true };

export async function getPrefs(): Promise<Prefs> {
  const out = await chrome.storage.local.get(PREFS_KEY);
  return { ...DEFAULTS, ...((out[PREFS_KEY] as Partial<Prefs> | undefined) ?? {}) };
}

export async function setPrefs(patch: Partial<Prefs>): Promise<Prefs> {
  const next = { ...(await getPrefs()), ...patch };
  await chrome.storage.local.set({ [PREFS_KEY]: next });
  return next;
}
