---
id: D1116
title: An addon page from a standalone repository ships a utilities-only stylesheet the host loads
status: accepted
date: 2026-12-01
supersedes:
applies-to:
  - packages/addon-admin-ui/src/layouts/AddonPageLoader.tsx
  - packages/addon-admin-ui/src/layouts/addon-page-utilities-css.ts
  - scripts/check-addon-page-css.ts
  - packages/develop/src/validate/utilities-css.ts
  - packages/ui-library/src/tailwind/theme-reference.css
---

## Context

D747 puts every page package of THIS repository into the admin-ui Tailwind
build: `index.css` carries one generated `@source` per page package, so the
host stylesheet already has the page's classes and the page ships no CSS. That
works only for packages the host build can read. A page published from a
STANDALONE repository is not in `packages/`, so none of its classes exist in the
host stylesheet and the page renders unstyled (planning#832): the remote's own
`dist/*.css` is never requested, and the host build cannot scan a package it
does not contain.

D747 rejected the obvious fix, loading the page's full Tailwind build: it
carries preflight, a second `@theme` and its own `:root` tokens, which fight the
host's light theme (Model Studio's `color-scheme: dark` was the example).

## Decision

D747 stays the rule for every page package in this repository. A page from a
standalone repository may instead declare `utilitiesCss` on its
`AddonPageDeclaration`: a path under the package's `dist/`, to a stylesheet that
holds Tailwind **utilities only**. When a page declares it AND its package is
not in the set the host build scans, `AddonPageLoader` injects
`<link rel="stylesheet">` for it, once per package, and mounts the page after it
loaded. A stylesheet that errors or does not answer in 8 s is logged and the page
mounts anyway; it never blocks.

The stylesheet carries no preflight, no `@theme`, no `@custom-variant`, no
`:root` / `:host` declaration and no `@property` other than Tailwind's own
`--tw-*` plumbing. It reads the host's tokens: ui-library exports
`@dominevo/ui-library/theme-reference.css`, written for `@reference`, so a
page's build compiles `bg-surface`, `text-foreground`, `gap-x-8` to rules that
read the host's variables and follow its dark / light theme without declaring
any. The CSS entry of an external addon is three lines:

```css
@layer theme, base, components, utilities;
@import "tailwindcss/utilities.css" layer(utilities);
@reference "@dominevo/ui-library/theme-reference.css";
```

The scanned set is not a hand list: `check-addon-page-css.ts --write` generates
it (`scanned-addon-page-packages.generated.ts`, next to the `@source` block it
mirrors) from the same package scan.

## Consequences

- A standalone page gets only the utilities it uses, in the host's theme; it
  cannot restyle the host, and a page that needs a new look needs the library to
  gain it (the closed design system).
- The host fetches one more file per such page, served by the existing
  `/api/addon-pages/<addonId>/*` route with a content-hash `?v=` like the entry.
- A page is unstyled, not broken, when its stylesheet is unreachable: the loader
  logs it and mounts.
- The admin-ui host and the page must agree on the Tailwind major (v4): the
  compiled rules reference the variable names the host's theme declares.

## Enforcement

- `scripts/check-addon-page-css.ts` refuses a package in the scanned set that
  declares `utilitiesCss` (a monorepo page stays on D747) and fails when the
  generated module is stale; specs in `scripts/__tests__/check-addon-page-css.spec.ts`.
- `dominevo develop validate <addon>` checks a declared `utilitiesCss` exists
  after the build and contains none of the above
  (`packages/develop/src/__tests__/utilities-css.spec.ts`).
- `AddonPageLoader.utilities-css.spec.tsx` pins the injection, the wait, the
  scanned-package exemption and the load-error path.
