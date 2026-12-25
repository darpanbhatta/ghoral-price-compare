// Post-build smoke test for the packaged extension.
//
// This exists because of a real bug: `src/background/index.ts` and
// `src/content/index.ts` shared a basename, Rollup collided their chunk names,
// and the service-worker loader ended up importing the CONTENT bundle. The
// worker then died on its first reference to `window`, every message went
// unanswered, and the on-page mark spun forever — with a build that reported
// success and a manifest that looked entirely correct.
//
// Nothing here replaces loading the extension in Chrome. It just makes that
// particular class of failure impossible to ship silently.

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

const read = (relative) => {
  const path = join(dist, relative);
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
};

const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));

// ── The two bundles must be distinct, and each must be the right one ─────────
const swEntry = manifest.background?.service_worker;
check(Boolean(swEntry), 'manifest has no background.service_worker');

const swLoader = read(swEntry) ?? '';
const swChunk = swLoader.match(/['"]([^'"]*\.js)['"]/)?.[1]?.replace(/^\.\//, '') ?? swEntry;
const swSource = read(swChunk) ?? '';

const contentEntry = manifest.content_scripts?.[0]?.js?.[0];
const contentLoader = contentEntry ? (read(contentEntry) ?? '') : '';
const contentChunk = contentLoader.match(/getURL\(\s*["']([^"']+)["']/)?.[1] ?? contentEntry;
const contentSource = contentChunk ? (read(contentChunk) ?? '') : '';

check(
  swChunk !== contentChunk,
  `the service worker and the content script resolve to the SAME chunk (${swChunk}). ` +
    'Entry modules must not share a basename — see the note atop serviceWorker.ts.',
);

// Fingerprints: code that belongs to exactly one of the two contexts.
check(
  swSource.includes('onInstalled'),
  'the service-worker chunk does not contain its lifecycle listeners — wrong chunk?',
);
check(
  !swSource.includes('__ghoralContentLoaded'),
  'the service-worker chunk contains CONTENT-SCRIPT code; it will die on `window`.',
);
check(
  contentSource.includes('__ghoralContentLoaded'),
  'the content-script chunk does not contain the content entry — wrong chunk?',
);
check(!contentSource.includes('onInstalled'), 'the content-script chunk contains BACKGROUND code.');

// ── A dynamically imported chunk must be web-accessible ─────────────────────
const war = (manifest.web_accessible_resources ?? []).flatMap((w) => w.resources ?? []);
check(
  contentChunk === contentEntry || war.includes(contentChunk),
  `content chunk ${contentChunk} is imported at runtime but is not in web_accessible_resources`,
);

// ── A production build must not leak development-only reach ─────────────────
if (!manifest.name.includes('(dev)')) {
  const hosts = [
    ...(manifest.host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap((cs) => cs.matches ?? []),
  ];
  check(
    !hosts.some((h) => h.includes('localhost')),
    'a production manifest lists a localhost host permission',
  );
  check(
    !hosts.includes('*://*/*') && !hosts.includes('<all_urls>'),
    'a production manifest requests all-sites host access',
  );
}

// ── `debugger` must be REQUIRED, never optional ─────────────────────────────
// Chrome marks `debugger` kFlagCannotBeOptional (see
// chrome/common/extensions/permissions/chrome_api_permissions.cc). Listed as
// optional it is silently discarded and every chrome.permissions.request() for
// it fails — which shipped once as a toggle that did nothing at all. The
// user-facing control is the `readerEnabled` preference instead.
check(
  (manifest.permissions ?? []).includes('debugger'),
  '`debugger` is missing from required permissions; the Google reader cannot run',
);
check(
  !(manifest.optional_permissions ?? []).includes('debugger'),
  '`debugger` is in optional_permissions, where Chrome silently discards it. ' +
    'It cannot be optional — see docs/PERMISSIONS.md.',
);

// ── The worker must actually EVALUATE ───────────────────────────────────────
// A service worker that throws while loading registers no listeners, so every
// message goes unanswered and the on-page mark spins forever. Node is not
// Chrome, but it shares the one property that matters here: there is no
// `window`. Importing the chunk against a minimal `chrome` stub proves the
// module graph is the worker's, and that it wires up its listeners.
async function verifyWorkerBoots() {
  if (!swChunk || !swSource) return;

  const listeners = { message: 0, installed: 0, startup: 0 };
  const sink = () => undefined;
  const event = (counter) => ({
    addListener: () => {
      if (counter) listeners[counter] += 1;
    },
    removeListener: sink,
    hasListener: () => false,
  });

  globalThis.chrome = {
    runtime: {
      getManifest: () => manifest,
      getURL: (p) => `chrome-extension://verify/${p}`,
      onMessage: event('message'),
      onInstalled: event('installed'),
      onStartup: event('startup'),
      getPlatformInfo: (cb) => cb?.({}),
      lastError: undefined,
      sendMessage: sink,
    },
    action: { onClicked: event(), setBadgeText: sink, setBadgeBackgroundColor: sink },
    storage: {
      local: { get: async () => ({}), set: async () => undefined },
      session: { get: async () => ({}), set: async () => undefined, remove: async () => undefined },
    },
    tabs: { create: sink, update: sink, remove: sink, query: async () => [], sendMessage: sink },
    scripting: { executeScript: async () => [] },
    permissions: {
      contains: async () => false,
      request: async () => false,
      remove: async () => false,
    },
    debugger: { attach: sink, detach: sink, sendCommand: sink, onEvent: event() },
  };

  try {
    await import(pathToFileURL(join(dist, swChunk)).href);
  } catch (error) {
    failures.push(`the service-worker chunk threw while loading: ${error.message}`);
    return;
  }

  check(
    listeners.message === 1,
    `the service worker registered ${listeners.message} onMessage listeners, expected 1 — ` +
      'nothing will answer the content script.',
  );
  check(
    listeners.installed >= 1 && listeners.startup >= 1,
    'the service worker did not register its lifecycle listeners.',
  );
}

await verifyWorkerBoots();

if (failures.length) {
  console.error('\nBuild verification FAILED:\n');
  for (const f of failures) console.error(`  x ${f}`);
  console.error('');
  process.exit(1);
}

console.log(
  `Build verified: worker=${swChunk} (boots, 1 message listener), content=${contentChunk}, ` +
    `${manifest.host_permissions.length} host permissions, name="${manifest.name}".`,
);
