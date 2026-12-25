# Architecture

Ghoral answers one question: _"who else sells this exact product, and for how
much?"_ Everything in the codebase is in service of that, in four steps.

## 1. Detect the product you're viewing

`src/content/contentScript.ts` is injected only on the apparel storefronts listed in
`src/content/apparelSites.ts`. That list is load-bearing twice: at runtime the
launcher fails **closed** against it, and at build time `manifest.config.ts`
turns it into the extension's `host_permissions` and content-script `matches`.
The permission the shopper is asked for is therefore exactly the set of sites the
code was ever going to touch.

`src/content/launcher.ts` decides whether the current page is a product page —
from JSON-LD, Open Graph tags, schema.org microdata, or (as a fallback) a price
plus an add-to-cart control. It is cheap, store-agnostic, and re-runs on SPA
navigation.

Nothing is scraped until the shopper presses the mark. Then
`src/content/detect.ts` reads the product's identity from the page: JSON-LD, the
`og:`/product meta tags, the visible `<h1>`, and live price nodes, with
named-retailer readers for the big sites that publish no structured data at all.

## 2. Read Google Shopping's seller cluster

This is the engine, in `src/sources/google/`, driven by `src/background/compare.ts`.

Google already clusters "the same product across sellers" from GTIN/feed data far
more reliably than any title matcher — but that data renders only in a real,
logged-in browser session. A plain server fetch, and even a commercial
browser-render service, comes back stripped. So the reader:

1. opens a **background tab** in the shopper's own session,
2. uses the Chrome DevTools Protocol to force that hidden tab to lay out and
   paint at a real size — Google gates its product grid on visibility, so an
   unpainted background tab reads zero tiles (`debuggerSession.ts`),
3. finds the tiles that match the product being compared, opens each one's
   product viewer, and expands its "More stores" seller list (`pageScripts.ts`,
   `reader.ts`). **Several cards, not one:** Google routinely splits a single
   product's merchants across cards that sit beside or below each other, so the
   candidate set is the top two cards by position, plus the best title match
   anywhere, plus every other qualifying card in the **first two rows** of the
   grid (measured from tile geometry, since Google's column count varies).
   `search()` opens each of them — the top two by position unconditionally, the
   rest while budget remains — and merges their clusters by seller domain, so an
   overlapping merchant is never double-counted. One card is one full page load,
   so this is the whole latency story: see `MAX_CARDS` / `READER_BUDGET_MS`,
4. reads the seller rows from the DOM **and** from the panel's own network
   response (`responseParsing.ts`), then closes the tab.

The files split along that seam:

| File                 | Responsibility                                                               |
| -------------------- | ---------------------------------------------------------------------------- |
| `constants.ts`       | Excluded sellers, blocked link domains, cache keys, the reader's design note |
| `clusterCache.ts`    | Session reuse, and recovering tabs from an evicted worker                    |
| `pageScripts.ts`     | The functions serialized INTO the Google page — each fully self-contained    |
| `debuggerSession.ts` | CDP wrappers, forced render, real pointer clicks                             |
| `responseParsing.ts` | Merchant URLs and prices recovered from captured response bodies             |
| `reader.ts`          | One product card: the render/click/collect loop                              |
| `tileToOffer.ts`     | Turning a card into an Offer — and refusing to, for spam and non-merchants   |
| `index.ts`           | `search()`: how many cards to read and how to merge their clusters           |

> **One comparison is one search.** The reader loads the results grid once and
> opens every card by clicking inside that page, closing the product viewer in
> between. It used to navigate per card, which fetched the identical query
> several times in a few seconds and provoked CAPTCHAs. Two rules keep the
> guarantee: if the reader cannot get back to the grid it stops rather than
> reloading, and the direct-to-product-URL fallback ends the walk. A challenge,
> if one appears anyway, is detected and stops the read — it is never read,
> solved, or worked around.

> **Why `pageScripts.ts` must not be refactored casually.** Its functions are
> stringified by `chrome.scripting.executeScript({ func })` and evaluated inside
> Google's page. Factoring a shared helper out of two of them produces a
> `ReferenceError` in the page and an apparently empty cluster — not an error.

## 3. Match, price, and rank

Matching is variant-aware so a comparison never shows the _wrong_ version of a
product. Cleat surface (FG/AG/SG/TF/IC), tier (Pro/Elite/Academy…), garment type,
audience (men/women/youth), and colorway are hard filters. See
`src/core/fashion.ts`, `src/core/normalize.ts`, `src/core/productIdentity.ts`,
and `src/core/resolve.ts`.

Surviving offers are priced and ranked by a pure function over shopper-facing
facts only (`src/core/rank.ts`). That module carries a neutrality contract in its
header: no affiliate data, no seller identity, no preferred-merchant list. Seller
trust (`src/core/trust.ts`) can only **exclude** a scam or a feed-error price — it
never reorders what remains, because a trust boost would quietly favour large
retailers, which is the bias the tool exists to remove.

The page the shopper is on is always kept as the baseline row that other offers
have to beat, even when its own price failed to extract.

## 4. Show the panel

`src/content/panelController.ts` owns the lifecycle — which state the panel is
in, when a stale async answer must be ignored, and when the panel goes away. It
draws nothing. Every pixel is a React view under `src/content/views/`, mounted
into a shadow root by `src/content/mount.tsx`.

Panel state is one discriminated union (`collapsed | loading | failure |
noMatches | results`). That is what replaced the previous `render(htmlString)`
approach: each state renders from data, so there is no HTML concatenation and
nothing to escape by hand.

Links go straight to each merchant's product page. There is no affiliate
redirect.

---

## Removed in 3.5.0: the direct retailer sweep

Earlier versions carried a complete second comparison path — per-retailer
first-party adapters (`sources/adapters/*`), an embedded-state reader, a rendered
search bridge, and a fan-out sweep in `background.js` — that read each store's own
site directly.

It had been **off** for a long time, behind `const ENABLE_RETAILER_SWEEP = false`,
because it was the lower-quality, higher-maintenance path and the historical
source of wrong-product matches. Roughly 4,000 lines that never ran still shipped
in the bundle and were the first thing a new contributor tried to understand.

It was removed rather than left dormant. The code is preserved on the
`experimental/retailer-sweep` branch and in the history of `main` at
`346bbaf`, so it can be recovered if Google Shopping coverage ever proves too
thin.

What survived from it: `src/sources/registry.ts`, which is no longer a fan-out
target list. It is now a directory used to identify the store the shopper is
currently on — so the panel can name it, mark it as the baseline row, and know
whether it is an own-label brand.

---

## A note on entry-point filenames

`src/background/serviceWorker.ts` and `src/content/contentScript.ts` are named
that way on purpose, and must keep distinct basenames.

Rollup derives a chunk's name from its entry file. When both entries were called
`index.ts` their chunk names collided, and crxjs wired the service-worker loader
to the **content** bundle. The worker then threw on its first reference to
`window`, so no message listener was ever registered: pressing the mark spun
forever, the build reported success, and the generated manifest looked correct.

`scripts/verify-build.mjs` runs after every `npm run build` (and in CI) and fails
if the two loaders ever resolve to the same chunk, if either chunk contains the
other context's code, or if a production manifest regains localhost access,
all-sites host access, or a required `debugger` permission.
