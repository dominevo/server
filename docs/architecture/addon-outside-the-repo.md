---
title: Develop an addon outside the repo
last-verified: 2026-12-01
applies-to:
  - scripts/lib/root-flag.ts
  - scripts/ui/lib/external-root.ts
  - scripts/typecheck-external.ts
---

# Develop an addon outside the repo

An addon can live in its OWN repository (for example `../addon-series-scraper`)
and still use the dev tools of this checkout. It never needs to sit under
`packages/`.

**Rule: never link, symlink or copy an external addon into the camstack-server
checkout.** npm workspaces pick up anything under `packages/`, so one linked
folder broke another session's `npm run ship` (the footprint guard failed on
it). Every tool below takes `--root <addon dir>` instead. The root is the
addon's own package root, the folder with its `package.json`.

## What runs where

| Need | Command (run from the camstack-server checkout) |
| --- | --- |
| Deploy to a dev hub | `dominevo deploy .` from the addon repo (it ships what is built) |
| UI check | `npm run ui:check -- src/pages/Main.tsx --root ../addon-x` |
| Translations | `npm run i18n:set -- page.save "Save" "Salva" --root ../addon-x` (also `i18n:get`, `i18n:keys`) |
| Changelog line | `npm run changelog:add -- --root ../addon-x "what changed for the operator" --type added` |
| Footprint | `npx tsx scripts/check-addon-dist-footprint.ts --root ../addon-x` |
| Typecheck | `npm run typecheck:root -- ../addon-x` |
| Format | `npx biome format --config-path . ../addon-x/src` (biome, this repo's `biome.json`; this CHECKS only — add `--write` to fix) |

- **`ui:check --root`**: paths resolve against the root; only
  `src/**/*.tsx|ts|css` are checked. A path it does not check is named in the
  output (`dropped <path>: …`), never ignored. The component and colour
  catalogue comes from the `@dominevo/ui-library` the root has installed
  (`node_modules/@dominevo/ui-library`); with none installed it prints a note
  and uses the workspace catalogue.
- **`i18n:* --root`**: works on `<root>/i18n/en.json` + `it.json`, or
  `<root>/src/i18n`, the same places in-repo addons keep them.
- **`changelog:add --root`**: writes `<root>/CHANGELOG.md` under `[Unreleased]`
  and creates the Keep-a-Changelog header when the file is missing.
- **Footprint `--root`**: measures the built entries of the root's
  `dominevo.addons[]` on this workspace's runner (build `packages/system`
  first), against the default 45 MB budget, or against an entry of
  `<root>/addon-dist-footprint-budgets.json` (same shape, with `reason` and
  `expires`, keyed `<dir name>:<addon id>`). It prints the `heapUsed` delta and
  the limit.
- **Typecheck**: tsgo with this repo's `tsconfig.base.json` strictness over
  `<root>/src`, modules resolved from the addon's own `node_modules`; prints
  errors only. Without it a formatter run on an addon with no shared config
  reformats whole files: pass the repo config as above.

## Shots against a live hub

Screenshots of an addon page need a running dev hub (`ui:shots` against a hub
is not wired yet, planning#842 phase 2). Whoever takes them by hand opens
dialogs and cancels: shots are read-only, they never save.

## Not covered yet

An addon gate (secret fields, casts, `console.*`, `tags.deviceId`, i18n parity,
`requires` read from the target hub) and `ui:shots --hub` are phase 2 and 3 of
planning#842.
