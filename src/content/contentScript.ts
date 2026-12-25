// NOTE ON THIS FILENAME: extension entry points must not share a basename.
// Rollup names a chunk after its entry file, so two `index.ts` entries collide
// into one chunk and crxjs can wire a loader to the wrong one — which silently
// runs content-script code inside the service worker. scripts/verify-build.mjs
// fails the build if that ever happens again.
// Content-script entry point for storefronts.
//
// One bundle carries the launcher, the page reader, and the React panel. They
// used to be three separate files with the panel injected on demand, which was
// only ever a workaround for having no bundler — and the source of the
// "detector build differs from worker" reload dance.

import { isApparelHost } from './apparelSites';
import { startLauncher } from './launcher';
import { startPanelController } from './panelController';

declare global {
  var __ghoralContentLoaded: boolean | undefined;
}

function boot(): void {
  if (window.top !== window) return; // top frame only, skip iframes
  // Keep one instance per page so timers, observers, and the panel are never
  // duplicated after a re-injection.
  if (globalThis.__ghoralContentLoaded) return;
  // Ghoral compares clothing, footwear, and accessories, so it runs ONLY on the
  // curated apparel retailers in apparelSites.ts. Fail CLOSED: the manifest
  // already limits where this script is injected, and this is the second gate.
  if (!isApparelHost(location.hostname)) return;
  globalThis.__ghoralContentLoaded = true;

  startLauncher();
  startPanelController();
}

boot();
