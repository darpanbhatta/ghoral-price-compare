# Security Policy

## Reporting a vulnerability

**Please do not open a public issue.**

Report privately through GitHub's
[Report a vulnerability](https://github.com/darpanbhatta/ghoral-price-compare/security/advisories/new)
form.

Please include what you can:

- what an attacker can do, and what they need in order to do it,
- the affected version (`chrome://extensions` shows it) and browser,
- a reproduction — a page, a payload, or a short script,
- whether it is already public.

You should get an acknowledgement within **3 business days** and an assessment
within **10**. Fixes for anything affecting shipped users go out as a patch
release; you'll be credited in [CHANGELOG.md](CHANGELOG.md) unless you'd rather
not be.

## Supported versions

Only the latest release is supported. This is a browser extension: Chrome updates
users automatically, so there is no back-porting.

## What this extension can do, and where the risk is

A browser extension that reads storefront pages deserves scrutiny. The honest
threat surface:

- **Host access.** The content script is injected only on the ~500 apparel
  domains in `src/content/apparelSites.ts`, which is also what generates the
  manifest's host permissions. There is no `<all_urls>` grant.
- **The `debugger` permission** is optional and off until the shopper turns it on
  from the popup. It attaches only to the extension's own temporary background
  tab, never to a tab the shopper is browsing. See
  [docs/PERMISSIONS.md](docs/PERMISSIONS.md).
- **The `ghoralai.com` bridge** (`src/content/websiteBridge.ts`) is the one path
  where a web page can ask the extension to act. The origin is checked three
  times over — in the manifest's content-script matches, in the bridge itself,
  and again in the worker's message router — and the only thing a page can send
  is a product title, length-capped, which is used solely as a search term.
- **No network calls to a Ghoral-controlled server.** The extension has no
  backend, no account, and no telemetry. Nothing about what you view leaves your
  machine.
- **Injected page scripts** in `src/sources/google/pageScripts.ts` run inside
  Google's page and return plain data across a structured clone. They read; they
  do not write, beyond the click that opens a seller cluster.

## What is out of scope

- Reports that Ghoral "scrapes" retailer pages. It reads what your own browser is
  already served, as you. It does not circumvent bot detection; a store that
  blocks a read is reported as unreadable.
- Findings that require the user to install a malicious extension or run
  attacker-supplied code in their own browser first.
- Missing hardening headers on `ghoralai.com` (a separate project).
