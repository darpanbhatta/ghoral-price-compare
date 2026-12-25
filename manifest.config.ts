// Typed, environment-aware manifest. Replaces the old hand-rolled
// scripts/gen-manifest.mjs: the version comes from package.json (so the two can
// never drift), the host list is derived from the apparel allowlist that the
// launcher already enforces at runtime, and the dev-only localhost bridge is
// emitted ONLY for `npm run dev`.
import { defineManifest } from '@crxjs/vite-plugin';
import { APPAREL_HOST_PATTERNS, EXCLUDED_HOST_PATTERNS } from './src/content/apparelSites.ts';
import pkg from './package.json' with { type: 'json' };

// The companion bridge on ghoralai.com. The Vite dev server origin is appended
// only in development so a production zip can never ship a localhost host
// permission (a Web Store review flag, and a real one).
const WEBSITE_ORIGINS = ['https://ghoralai.com/*', 'https://www.ghoralai.com/*'];
const DEV_WEBSITE_ORIGINS = ['http://localhost:5173/*'];

export default defineManifest(({ mode }) => {
  const isDev = mode === 'development';
  const websiteOrigins = isDev ? [...WEBSITE_ORIGINS, ...DEV_WEBSITE_ORIGINS] : WEBSITE_ORIGINS;

  return {
    manifest_version: 3,
    name: isDev ? 'Ghoral Price Compare (dev)' : 'Ghoral Price Compare',
    version: pkg.version,
    description:
      "See it cheaper. While you shop, Ghoral compares the item you're viewing across sellers.",

    // `storage` — local preferences only, no account and no server.
    // `scripting` — read the product title from the tab the shopper is on.
    // `activeTab`  — grants that read when the toolbar button is pressed.
    // `debugger`  — the Google Shopping seller-cluster reader.
    //
    // `debugger` is declared here, and NOT in optional_permissions, because
    // Chrome does not allow it to be optional: it carries kFlagCannotBeOptional
    // in chrome/common/extensions/permissions/chrome_api_permissions.cc, so
    // Chrome discards it from optional_permissions and every
    // chrome.permissions.request() for it fails. The user-facing control is
    // therefore a stored preference, defaulting to OFF, which gates whether the
    // reader ever runs — see docs/PERMISSIONS.md.
    permissions: ['storage', 'scripting', 'activeTab', 'debugger'],

    // Required hosts, and nothing else:
    //  • the apparel storefronts the launcher is allowed to appear on,
    //  • Google (the seller-cluster reader),
    //  • ghoralai.com (the companion bridge).
    // The old `*://*/*` grant is gone; a store that is not on the list can be
    // added at runtime through `optional_host_permissions` below.
    host_permissions: [...APPAREL_HOST_PATTERNS, 'https://www.google.com/*', ...websiteOrigins],
    optional_host_permissions: ['https://*/*'],

    icons: {
      '16': 'icon16.png',
      '32': 'icon32.png',
      '48': 'icon48.png',
      '128': 'icon128.png',
    },
    action: {
      default_title: 'Ghoral — compare this product',
      default_popup: 'src/ui/popup/index.html',
      default_icon: {
        '16': 'icon16.png',
        '32': 'icon32.png',
        '48': 'icon48.png',
        '128': 'icon128.png',
      },
    },
    background: {
      service_worker: 'src/background/serviceWorker.ts',
      type: 'module',
    },
    web_accessible_resources: [
      {
        resources: ['icon16.png', 'icon32.png', 'icon48.png', 'icon128.png', 'logo-deer.png'],
        matches: APPAREL_HOST_PATTERNS,
      },
    ],
    content_scripts: [
      {
        // One bundle: the deer launcher, the product reader, and the React
        // panel. Injecting the panel separately at click time was only ever a
        // workaround for having no bundler.
        matches: APPAREL_HOST_PATTERNS,
        exclude_matches: EXCLUDED_HOST_PATTERNS,
        js: ['src/content/contentScript.ts'],
        run_at: 'document_idle',
      },
      {
        matches: websiteOrigins,
        js: ['src/content/websiteBridge.ts'],
        run_at: 'document_start',
      },
    ],
  };
});
