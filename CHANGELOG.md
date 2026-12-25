# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Versions before 3.5.0 shipped without a changelog; `3.4.42` was the last of them.
This repository starts from the current
version.

## [3.5.0] - 2026-08-25

The pre-release pass: same product, packaged as something other people can build
on. Nothing about how a comparison is decided changed — the matching, pricing,
and ranking code is the same logic, now typed and covered.

### Added

- **Vite + [@crxjs/vite-plugin](https://crxjs.dev) build.** `npm run dev` gives
  HMR against an unpacked extension in `dist/`; `npm run build` produces the
  release bundle. There is no more shipping of raw source.
- **A typed, environment-aware manifest** (`manifest.config.ts`). The version now
  derives from `package.json`, so the two can no longer drift, and the dev-only
  `localhost:5173` bridge origin is emitted only for `npm run dev`.
- **A toolbar popup**, which is where the optional reader permission is granted
  and where a comparison can be started for a page the on-page mark does not
  appear on.
- **ESLint** with type-aware `typescript-eslint` rules, and **CI**
  (`.github/workflows/ci.yml`) running format, lint, typecheck, and tests on every
  pull request, plus a build that uploads the unpacked extension as an artifact.
- **husky + lint-staged** pre-commit hook, so formatting and lint cannot regress.
- **`scripts/verify-build.mjs`**, a post-build smoke test of `dist/`: the worker
  and content bundles must be distinct and correct, runtime-imported chunks must
  be web-accessible, and a production manifest must not regain localhost access,
  all-sites host access, or a required `debugger` permission.
- **Governance**: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, this
  changelog, and issue/PR templates.
- **`docs/ARCHITECTURE.md`** and **`docs/PERMISSIONS.md`**, the latter being the
  concrete Web Store plan for the `debugger` permission.
- Tests for the comparison panel's states, the popup's permission flow, and —
  most usefully — a test that rebuilds each injected Google page script with no
  module scope and runs it, which is the only way the "it silently closed over a
  helper" failure mode shows up before production.

### Changed

- **The reader now opens every qualifying card in the first two rows.** Google
  routinely splits one product's merchants across several cards, and the reader
  previously considered only the top two cards by position plus the single best
  title match — so a matching card beside or below them was dropped along with
  its sellers, and when the brand/colour gate narrowed the pool to one card it
  stopped after one card entirely.

  The candidate set is now every card in the first two rows that clears the
  variant gates, measured from tile geometry rather than a fixed card count
  (Google's column count varies). The two top-ranked cards by position stay at
  the head and are read regardless of the clock; the rest follow in
  best-match-first order and are read while budget remains.

  **This makes a full comparison materially slower.** Each card costs a fresh
  tab and a full page load, so the reader's budget went from 15s to 34s and
  `GOOGLE_SHOPPING_TOTAL_MS` from 16s to 38s. A product Google lists on one card
  is as fast as before; one split across six cards now takes most of that
  budget — and returns the sellers that were previously missed. The ceilings are
  `MAX_CARDS`, `GUARANTEED_CARDS`, and `READER_BUDGET_MS` in
  `src/sources/google/index.ts`.

- **The best-ranked card is no longer demoted by later reads.** `primary` — the
  run that supplies status and diagnostics — was whichever card produced a
  cluster LAST, so opening more cards quietly replaced Google's top-ranked
  answer with the last one read. It is now the first card that produced a
  cluster; later cards contribute sellers only.
- **Renamed to `ghoral-price-compare`.** The old name claimed two things that
  weren't true: it is not a Google product, and there is no model or inference
  anywhere in it — it is a deterministic price-comparison matcher. The
  `package.json` name and the manifest name ("Ghoral Price Compare") now agree.

- **Migrated to TypeScript** under `strict`, in full. The migration surfaced
  several latent bugs, listed under Fixed.
- **The comparison panel is React**, rendered into a shadow root, one folder per
  view under `src/content/views/`. This removed the `innerHTML`-into-shadow-root
  pattern and the hand-rolled HTML escaping that went with it.
- **Restructured** to `src/` + `public/` + `dist/`. `background.js` (2,407 lines),
  `sources/googleShopping.js` (2,684), and `content/detect.js` (1,373) were split
  into focused modules.
- **The launcher and the panel are one content script.** The panel used to be
  injected on demand with `chrome.scripting.executeScript({ files })`, which was
  only ever a workaround for having no bundler — and the source of the "page
  detector build differs from worker" reload dance.
- **Tests moved to Vitest**, matching the build tooling.

### Removed

- **`*://*/*` host permission.** Host access is now the ~500 apparel domains the
  launcher already enforced at runtime, plus Google and ghoralai.com. The
  allowlist generates the manifest, so the permission asked for is exactly the
  set of sites the code was going to touch. `https://*/*` remains available as an
  optional permission that nothing requests today.
- **The `debugger` capability from the default experience.** The permission is
  still requested at install — Chrome marks it `kFlagCannotBeOptional` and
  discards it from `optional_permissions` — but it is now **unused** until the
  shopper turns on "Compare across sellers" in the new popup. Until then no
  debugger session is attached and Chrome's banner never appears. With it off, a
  comparison returns a clear "the reader is off, here's where to turn it on"
  result instead of a mysteriously empty panel. See `docs/PERMISSIONS.md`.
- **`localhost:5173` from the production manifest.** Development-only builds
  still carry it.
- **The dormant direct retailer sweep** — `sources/adapters/*`,
  `sources/embeddedState.js`, `sources/renderedSearch.js`, `sources/offer.js`,
  the fan-out helpers in `registry.js`, and the sweep paths in `background.js`.
  Roughly 4,000 lines that had been off behind `ENABLE_RETAILER_SWEEP = false`
  and still shipped in the bundle. `retailerForDomain()` survives: the
  registry is now a directory for identifying the store the shopper is on.
- **`scripts/gen-manifest.mjs`**, replaced by `manifest.config.ts`.
- Two other pieces of dead code the type checker found: `resolveOffers()` (the
  general clustering path, unused since page comparison became target-anchored)
  and the `SPORT_STOP` word set in the query builder.

### Fixed

- **Comparisons could hang on "Finding the best deal".** The panel script is now
  long-lived instead of re-injected per comparison, and its SPA-navigation
  watcher kept the URL it saw at page load. A URL change that happened before
  the click but had not yet been caught by the 500ms poll would fire mid-read,
  bump the comparison revision, and silently discard the worker's answer. The
  watcher is re-synced when a comparison starts, restoring the guarantee the old
  re-injection gave for free. Covered by `src/content/panelController.test.ts`.
- **SPA navigations were detected up to 500ms late.** The port dropped the
  `history.pushState`/`replaceState` wrappers and the `window.navigation`
  listener, leaving only `popstate` and the poll. Restored.
- **"Try again" after a failure skipped re-detection.** The original had two
  retry behaviours — a failure restarts from product detection, a completed
  no-match re-runs only the search — and the port collapsed them into one.
  Restored.
- **The reader now issues ONE `google.com/search` per comparison, not one per
  card.** `renderAndRead` created its own tab and navigated it, so reading three
  cards meant fetching the identical query three times inside fifteen seconds —
  a repeated-identical-request pattern that got sessions challenged, and pure
  waste besides: the grid was already loaded and cards are opened by _clicking_
  inside it.

  The card walk moved inside a single loaded page. Between cards the reader
  closes the product viewer (its own close control, then Escape, then a
  same-document `history.back()`) and clicks the next card. If it cannot get
  back to the grid it **stops rather than reloading**, so the one-request
  guarantee holds. The single remaining navigation — the direct-to-product-URL
  fallback for a card that will not open by clicking — now ends the walk, for
  the same reason.

  With coverage no longer costing requests, `MAX_CARDS` went back up to six
  (the first two rows), pacing dropped to 600ms, and the budget is 26s.

- **The reader could provoke a Google CAPTCHA, and could not tell when it had.**
  Each card it opens costs a full `google.com/search` page load, so raising the
  card limit to eight meant eight identical searches from one IP inside half a
  minute — an automated-traffic signature. Worse, nothing detected the
  challenge, so the reader kept requesting into it.

  The card limit is back down to three, paced 1.2s apart, and a CAPTCHA /
  "unusual traffic" page is now detected and **stops the read immediately** — no
  further cards, no tie-break re-reads, no retries. The panel says what happened
  and asks the shopper to complete the check themselves in their own tab.
  Nothing reads, solves, or works around the challenge; the only lever used is
  making fewer requests.

  Full two-row coverage needs the reader to walk cards WITHIN one loaded page
  rather than reloading per card — the grid is already loaded and cards are
  opened by clicking, so the reload is pure waste. Until that lands, `MAX_CARDS`
  stays low.

- **The department was only detected on stores that put it in the title.** Nike
  writes "Men's Soccer Cleats"; adidas writes "F50 Hyperfast Elite Firm Ground
  Soccer Cleats" and puts the department in the breadcrumb trail instead — as do
  Zara, H&M, ASOS, Nordstrom and Foot Locker. Two things were wrong: the page
  reader never returned the breadcrumb trail at all, and the audience derivation
  only looked at title, description, and URL. So on most of the allowlist the
  source audience came back unknown, which switched the men's/women's/kids' gate
  OFF exactly where it was needed, and a kids' listing could be priced against a
  men's product.

  The trail is now read (structured `BreadcrumbList` first, then the visible
  breadcrumb nav, scoped so it cannot pick up the global navigation), and
  `core/audience.ts` resolves the department from declared metadata, then the
  trail, then the URL, then the title, then the description — skipping any
  signal that names two departments, and returning null on an explicit
  "unisex". Returning null still means "the page does not say", which disables
  the gate rather than guessing.

  The kids vocabulary also gained the forms stores actually use — `children`,
  `juniors`, `grade school`, `pre school` — in `core/fashion.ts`, so every
  matcher path benefits, and in the reader's own inlined copy. "Baby" is
  deliberately excluded: it collides with the colourway "Baby Blue".

- **An artificial-grass cleat could pass the firm-ground gate.** The surface
  vocabulary knew "artificial ground" but not "artificial grass" — which is how
  adidas and most retailers actually write AG — so an AG boot read as
  _unknown_ surface and slipped through a gate that only rejects a stated
  conflict. Added to the reader, `core/fashion.ts`, and `core/productIdentity.ts`.
- **The popup's reader switch did nothing.** It called
  `chrome.permissions.request({ permissions: ['debugger'] })`, which always
  fails: Chrome marks `debugger` `kFlagCannotBeOptional`, discards it from
  `optional_permissions`, and rejects the request. The rejection was swallowed
  by a `try/finally` with no `catch`, so pressing the switch was a silent no-op.
  The switch is now a stored preference, every failure path is surfaced in the
  popup, and `scripts/verify-build.mjs` fails any build that puts `debugger`
  back in `optional_permissions`.
- **The service worker loaded the content-script bundle.** Both entry modules
  were named `index.ts`; Rollup collided their chunk names and crxjs wired the
  service-worker loader to the wrong one. The worker died on its first reference
  to `window`, so no message listener was registered and pressing the on-page
  mark hung forever — while the build reported success. Entries are now
  `serviceWorker.ts` and `contentScript.ts`, and `scripts/verify-build.mjs`
  fails the build if the two ever resolve to the same chunk again.
- `headingHasBrand()` in the Google reader was being handed a DOM element where
  it expected the cleaned card title, so the apparel brand gate never matched.
- `landedFromOffer()` returned a `NaN` total for a product whose price had not
  extracted yet, instead of `null`. The panel now reliably reads "Price
  unavailable" on a page that paints its title before its price.
- Removed a `trustGoogleCluster` option that was passed into `buildGroup()` and
  never read — the price/trust/median sanity checks always applied to every
  engine, as the surrounding comment says they should.
