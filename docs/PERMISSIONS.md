# The `debugger` permission

This is the extension's one unusual permission, and the biggest risk to a Chrome
Web Store listing. This document is the plan for it.

## What it is used for

Google Shopping's cross-seller cluster is the comparison engine. Reading it
requires two things that no other extension API provides:

1. **A background tab that actually renders.** Google gates its product grid on
   visibility. A hidden background tab is never painted, so it lays out nothing
   and the reader finds zero tiles — the confirmed cause of every historical "0
   tiles" run. `Emulation.setDeviceMetricsOverride` plus
   `Page.setWebLifecycleState` over the DevTools Protocol makes the renderer lay
   out and paint at a real size while the tab stays in the background.
2. **A real pointer event.** Some Shopping surfaces ignore a synthetic DOM click
   and will not open the seller cluster without
   `Input.dispatchMouseEvent`.

Both live in `src/sources/google/debuggerSession.ts`. Nothing else in the
extension touches `chrome.debugger`, and the session is attached to the reader's
own temporary tab only — never to a page the shopper is browsing.

## Why the shopper sees a banner

While a comparison runs, Chrome shows a persistent **"Ghoral started debugging
this browser"** banner. This is not incidental: it is Chrome telling the user
that an extension holds an unusually powerful capability, and it is correct to
show it.

The banner appears when a comparison starts and disappears when the reader
detaches, which is at the end of every read including the failure paths (see the
`finally` block in `reader.ts`).

## Why it cannot be an optional permission

The obvious design — declare `debugger` in `optional_permissions` and request it
from the popup on an explicit opt-in — **does not work, and fails silently.**

Chrome marks `debugger` with `kFlagCannotBeOptional`, in
[`chrome/common/extensions/permissions/chrome_api_permissions.cc`](https://chromium.googlesource.com/chromium/src/+/main/chrome/common/extensions/permissions/chrome_api_permissions.cc):

```cpp
{APIPermissionID::kDebugger, "debugger",
 APIPermissionInfo::kFlagImpliesFullURLAccess |
     APIPermissionInfo::kFlagCannotBeOptional |
     APIPermissionInfo::kFlagRequiresManagementUIWarning},
```

Listed under `optional_permissions` it is discarded when the manifest is parsed,
and every `chrome.permissions.request({ permissions: ['debugger'] })` rejects.
This project shipped exactly that mistake once: a toggle in the popup that did
nothing at all when pressed. `scripts/verify-build.mjs` now fails any build that
puts `debugger` back in `optional_permissions`.

## How the risk is managed instead

**The permission is held, but unused by default.** `debugger` is a required
permission, so it appears in the install prompt. What it does NOT do is run: the
reader is gated on a stored preference, `readerEnabled`, which starts **off**.
Until the shopper turns on "Compare across sellers" in the popup, no debugger
session is ever attached and Chrome's banner never appears.

**The opt-in is informed.** The popup states plainly what the banner is, why it
appears, and that leaving the switch off means the capability is never used —
before the shopper decides.

**Declining degrades honestly.** `src/background/compare.ts` checks the
preference before starting a read. With it off, the comparison returns
`engine: 'reader-disabled'` and the panel says the feature is off and where to
turn it on — instead of the mysteriously empty result the shopper would
otherwise get.

**It stays revocable.** The same switch turns it back off, and the extension
re-checks `chrome.permissions.contains` on every popup open, so a permission
stripped by enterprise policy disables the switch with an explanation rather
than failing at comparison time.

**The scope is narrow and auditable.** All `chrome.debugger` use is in
`src/sources/google/debuggerSession.ts`. The session attaches to a tab the
extension created for the read and detaches in a `finally` block, on every path
including failures.

## What to tell Web Store review

The single-purpose justification, in the terms the review process asks for:

- **Single purpose:** compare the price of the product the user is viewing across
  other sellers.
- **Why `debugger`:** the seller list is rendered client-side by Google and is
  only present in a painted, logged-in browser session. `chrome.debugger` is used
  solely to force the extension's own temporary background tab to render and to
  dispatch a click inside it. It is never attached to a user's tab, never used to
  read another extension's context, and never used to modify a page the user is
  viewing.
- **Scope:** one tab, opened and closed by the extension, for the duration of one
  comparison.
- **User control:** the capability is off on install and gated behind an
  explicit in-product opt-in that explains the banner; it is revocable from the
  same switch; and the extension has a working degraded mode without it. Chrome
  does not permit this permission to be optional (see above), so an in-product
  gate is the strongest control available.

## If review still rejects it

The fallback is not "ship it anyway". In order of preference:

1. **Ship the degraded build.** Everything except the Google reader already works
   without `debugger`: page detection, product identity, the panel, and the
   source-price baseline. A listing that compares nothing is not worth much, so
   this is a stopgap, not an answer.
2. **Revive the direct retailer sweep.** Per-store first-party readers need no
   privileged permission at all. That path exists on the
   `experimental/retailer-sweep` branch (see [ARCHITECTURE.md](ARCHITECTURE.md)).
   It is more maintenance and historically less accurate, but it is a real
   product without `debugger`.
3. **Distribute unpacked / self-hosted** for users who want the full reader,
   while the Store listing carries the degraded build.

Decide this **before** counting on a listing.
