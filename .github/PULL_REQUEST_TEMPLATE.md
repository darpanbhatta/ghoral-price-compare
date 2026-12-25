## What this changes

<!-- One paragraph. What behaviour is different afterwards? -->

## Why

<!-- The reasoning that isn't obvious from the diff. This codebase's comments
     explain *why*; a PR body should too. -->

## How it was verified

<!-- Which store, which product page, what the panel showed before and after.
     A screenshot of the panel is worth a lot here. -->

## Checklist

- [ ] `npm run check` passes (format, lint, typecheck, tests)
- [ ] `npm run build` succeeds and the unpacked `dist/` loads in Chrome
- [ ] Behaviour changes to matching, pricing, or ranking come with a test that
      would have failed before this change
- [ ] New cases that motivated a matcher change were added to
      `src/core/matcher-corpus.json`
- [ ] No new entry in `permissions` — or, if there is one, it is justified here
      and in `docs/PERMISSIONS.md`
- [ ] `CHANGELOG.md` updated under an Unreleased heading
