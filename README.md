# Ghoral Price Compare

[![CI](https://github.com/darpanbhatta/ghoral-price-compare/actions/workflows/ci.yml/badge.svg)](https://github.com/darpanbhatta/ghoral-price-compare/actions/workflows/ci.yml)

> See it cheaper. While you shop, Ghoral compares the item you're viewing across
> sellers and shows you where it's cheapest — without leaving the page.

Ghoral is a Chrome (Manifest V3) extension for clothing, footwear, and
accessories. On a product page it identifies the exact item you're looking at,
finds the other sellers carrying that same item, and shows a ranked comparison —
cheapest first. Everything runs in **your own browser session**: no account, no
Ghoral server, no telemetry.

![Ghoral comparing an adidas running shoe across sellers — the panel fills with ranked stores, cheapest first](docs/media/demo.gif)

---

## Install and develop

```bash
npm install
npm run dev
```

`npm run dev` starts Vite with [@crxjs/vite-plugin](https://crxjs.dev) and writes
an unpacked extension to `dist/`, with HMR for the popup and the injected panel.
Load it once:

1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** → select `dist/`.
3. Open the popup and turn on **Compare across sellers**. The reader is off by
   default (see [Permissions](#permissions), below).
4. Open a product page on an apparel retailer and press the on-page mark.

The dev build is named "Ghoral Price Compare (dev)" and is the only build that
carries the `localhost:5173` bridge origin, so it can sit beside a release
install without either shadowing the other.

To watch what the engine is doing: `chrome://extensions` → Ghoral → **service
worker**. Every step is logged (`[ghoral]`, `[gshop]`), including which Google
tile was matched and why.

## Build

```bash
npm run build     # production bundle → dist/
```

`dist/` is a complete unpacked extension and is what gets zipped for the Web
Store. CI uploads it as a build artifact on every push, so you can download and
load a branch's build without checking it out.

## Project structure

```
src/
  background/     service worker: message routing, page reads, the compare pipeline
  content/        behaviour on a storefront page
    views/        every pixel — one folder per view (component + CSS + test)
  core/           product identity, matching, pricing, ranking (+ colocated tests)
  sources/google/ the Google Shopping seller-cluster reader
  lib/            small shared helpers
  ui/popup/       the toolbar popup
public/           icons and the deer logo, copied verbatim into dist/
manifest.config.ts  the typed, environment-aware manifest
```

`src/content/` holds behaviour and `src/content/views/` holds rendering; nothing
outside `views/` touches the DOM for presentation. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
explains how a comparison actually runs.

## Testing

```bash
npm test          # Vitest, once
npm run test:watch
npm run check     # format + lint + typecheck + test, the same gate CI runs
```

Pure logic (`src/core/`) and the panel views are covered. `src/core/matcher-corpus.json`
is a parity corpus: every case in it pins a matcher disposition, so a regression
in product identity shows up as a named failing test rather than a silent
wrong-product comparison.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, branch and commit conventions,
and what a change is expected to come with. Please also read the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Permissions

Because this extension is open source, here is an honest accounting of every
permission, and why it is needed.

**Requested at install:**

| Permission                 | Why                                                                                                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                  | Session-only caches (recent comparisons, reader-tab recovery) and your local preferences. Nothing is synced.                                                                |
| `scripting`                | Reads the product from the tab you triggered a comparison on, and runs the reader functions inside the Google tab.                                                          |
| `activeTab`                | Grants that read when you press the toolbar button.                                                                                                                         |
| ~500 apparel storefronts   | Where the on-page mark is allowed to appear. The list is [`src/content/apparelSites.ts`](src/content/apparelSites.ts) and it fails **closed** — no entry, no mark, no read. |
| `https://www.google.com/*` | Renders and reads the Google Shopping results page.                                                                                                                         |
| `ghoralai.com`             | Lets the Ghoral website ask the installed extension to run a comparison.                                                                                                    |

**Optional, and off until you turn it on:**

| Permission    | Why                                                                                                                                                                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `debugger`    | Forces the hidden background tab to actually render, and dispatches real pointer clicks to Google's Shopping UI. Chrome shows a "started debugging this browser" banner while a comparison runs. This is the extension's one unusual permission and it gets its own document: [docs/PERMISSIONS.md](docs/PERMISSIONS.md). |
| `https://*/*` | Requested on demand if support ever extends past the apparel allowlist. Nothing requests it today.                                                                                                                                                                                                                        |

There is no `<all_urls>` grant and no background network call to any
Ghoral-controlled server. The extension has no backend.

### Privacy

- **No account, no telemetry, no analytics.** Comparisons run in your session and
  the results are shown to you; nothing is sent anywhere Ghoral controls.
- **Comparison ignores your location and ZIP.** Ranking is item price only.
- **No bot-detection circumvention.** Ghoral reads only what your own logged-in
  browser is already served, as you, from your IP. A store that blocks the read
  is reported as unreadable — never worked around.

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md). Please do not open a
public issue for one.

## License

MIT — see [LICENSE](LICENSE).
