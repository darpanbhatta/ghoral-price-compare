# Contributing

Thanks for taking a look. This is a small, opinionated codebase; the notes below
are mostly about the few places where the obvious change is the wrong one.

## Setup

```bash
npm install
npm run dev        # Vite + crxjs, writes an unpacked extension to dist/
```

Then `chrome://extensions` → **Developer mode** → **Load unpacked** → `dist/`.
The dev build is named "Ghoral Price Compare (dev)" so it can sit beside a
release install.

## The gate

```bash
npm run check      # format:check + lint + typecheck + test
```

CI runs exactly this on every pull request, plus a production build. Run it
locally before pushing — a pre-commit hook (husky + lint-staged) formats and
lints staged files, but it does not typecheck or run tests.

Individually:

```bash
npm run format      # prettier --write
npm run lint        # eslint, type-aware
npm run lint:fix
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run test:watch
npm run verify      # smoke-test the built dist/ (also runs as part of build)
```

## Conventions

**Branches.** `type/short-description`, e.g. `fix/zara-price-baseline`,
`feat/popup-reader-toggle`, `chore/bump-vite`.

**Commits.** Imperative mood, one logical change. The body is where the _why_
goes; the codebase's comments are unusually explanatory and commit messages
should match that standard.

**Pull requests.** Fill in the template. A PR that changes matching or ranking
behaviour needs a test that would have failed before it.

## Where things go

- `src/content/` is behaviour. `src/content/views/` is rendering. Nothing outside
  `views/` should touch the DOM for presentation.
- **One view per folder** — component, styles, and test together
  (`views/Panel/Panel.tsx`, `Panel.css`, `Panel.test.tsx`). A view that grows
  sub-parts, hooks, or fixtures grows inside its own folder rather than spilling
  into a flat directory. Shared pieces live in `views/shared/`.
- `src/core/` is pure logic with colocated `*.test.ts`. It must not import
  `chrome.*` or touch the DOM — that is what keeps it testable in Node.
- Icons and the logo are static assets in `public/`, copied verbatim to `dist/`.

## Things that will bite you

**`src/sources/google/pageScripts.ts` functions must stay self-contained.** They
are stringified by `chrome.scripting.executeScript({ func })` and evaluated
inside Google's page. A helper factored out to module scope does not exist there:
you get a `ReferenceError` in the page and an apparently empty cluster, not an
error you can see. Type-only imports are fine — types are erased.

**`||` is usually deliberate, `??` usually isn't.** Throughout the page readers a
title, brand, or price that extracted as an _empty string_ must fall through to
the next candidate. `prefer-nullish-coalescing` is switched off in
`eslint.config.js` for exactly this reason; don't reintroduce it file by file.

**Entry points must not share a basename.** `src/background/serviceWorker.ts`
and `src/content/contentScript.ts` are named that way because Rollup names a
chunk after its entry file — two `index.ts` entries collide and crxjs can load
the wrong bundle into the wrong context, which fails silently. `npm run build`
runs `scripts/verify-build.mjs` to catch it.

**Don't add a ranking signal that isn't a shopper-facing fact.** `src/core/rank.ts`
carries a neutrality contract in its header. Seller trust gates eligibility and
never reorders. If a change can't be explained to a shopper as "this is a better
deal for you", it doesn't belong there.

**The manifest is generated.** Edit `manifest.config.ts`, never `dist/manifest.json`.
Host permissions and content-script matches come from
`src/content/apparelSites.ts`; the version comes from `package.json`. Adding a
retailer to the allowlist widens the extension's permissions, so say so in the PR.

**Adding a permission is a product decision.** `debugger` took a whole document
([docs/PERMISSIONS.md](docs/PERMISSIONS.md)) and an opt-in flow. Anything new in
`permissions` needs the same treatment before it ships.

## Testing

`src/core/matcher-corpus.json` pins the matcher's disposition (exact / similar /
reject) for a corpus of real listing pairs. If you change matching, add the case
that motivated the change to the corpus. A regression there fails as a named test
rather than as a silent wrong-product comparison.

View tests run in jsdom via a `// @vitest-environment jsdom` docblock at the top
of the file; everything else runs in Node.

## Reporting a security issue

Please don't open a public issue. See [SECURITY.md](SECURITY.md).
