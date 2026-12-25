// The Chrome DevTools Protocol side of the reader.
//
// `chrome.debugger` is the extension's one privileged permission and it is
// OPTIONAL — see docs/PERMISSIONS.md. It buys two things nothing else can:
//   • a background tab that actually LAYS OUT and PAINTS (Google gates its
//     product grid on visibility, so an unpainted tab reads zero tiles), and
//   • a real pointer event, which some Shopping surfaces require before they
//     will open the seller cluster.
// Everything here is a thin promise wrapper; the reader owns the session.

/** True when the shopper has granted the optional `debugger` permission. */
export async function hasDebuggerPermission(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: ['debugger'] });
  } catch {
    return false;
  }
}

export interface Point {
  x: number;
  y: number;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Poll the Google page for a meaningful state instead of paying a fixed wait
// on every fast connection. The cap preserves the old reader's safety bounds.
export async function pollPage<T extends { opened?: boolean }>(
  tabId: number,
  check: () => T,
  { timeoutMs = 1500, intervalMs = 175 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  let latest: T | null = null;
  while (Date.now() < deadline) {
    try {
      const [{ result } = {}] = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'ISOLATED',
        func: check,
      });
      latest = (result as T | undefined) ?? null;
      if (latest?.opened) return latest;
    } catch {
      // Navigation and a transient Google re-render are expected here.
    }
    await sleep(intervalMs);
  }
  return latest;
}

// ── chrome.debugger promise wrappers (one session for the whole read) ─────────
export function dbgAttach(target: chrome.debugger.Debuggee): Promise<void> {
  return new Promise<void>((resolve, reject) =>
    chrome.debugger.attach(target, '1.3', () =>
      chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(),
    ),
  );
}
export function dbgDetach(target: chrome.debugger.Debuggee): Promise<void> {
  return new Promise<void>((resolve) => chrome.debugger.detach(target, () => resolve()));
}
export function dbgSend<T = unknown>(
  target: chrome.debugger.Debuggee,
  method: string,
  params?: Record<string, unknown>,
): Promise<T> {
  return new Promise<T>((resolve, reject) =>
    chrome.debugger.sendCommand(target, method, params ?? {}, (r) =>
      chrome.runtime.lastError
        ? reject(new Error(chrome.runtime.lastError.message))
        : resolve(r as T),
    ),
  );
}

// A hidden background tab is not painted, and Google gates its product grid on
// visibility — so it never renders and we read 0 tiles (the confirmed cause of
// every "0 tiles" run). Forcing device metrics over the DevTools protocol makes
// the renderer lay out and paint at a real size even while the tab stays in the
// background, and keeping the page's lifecycle 'active' stops Chrome freezing
// it. Re-applied after navigation because a load can clear the override.
export async function forceRender(target: chrome.debugger.Debuggee): Promise<boolean> {
  try {
    await dbgSend(target, 'Page.enable');
    await dbgSend(target, 'Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 2400,
      deviceScaleFactor: 1,
      mobile: false,
      screenOrientation: { type: 'portraitPrimary', angle: 0 },
    });
    await dbgSend(target, 'Page.setWebLifecycleState', { state: 'active' }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

// Google ignores synthetic DOM clicks in some Shopping surfaces. A real pointer
// event over the already-attached debugger session behaves like a shopper click.
export async function clickAtPoint(
  target: chrome.debugger.Debuggee,
  point: Point | null | undefined,
): Promise<boolean> {
  if (!point || !globalThis.chrome?.debugger) return false;
  try {
    await dbgSend(target, 'Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1,
    });
    await dbgSend(target, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: point.x,
      y: point.y,
      button: 'left',
      clickCount: 1,
    });
    return true;
  } catch {
    return false;
  }
}
