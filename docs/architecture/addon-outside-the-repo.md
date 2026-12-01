---
title: Develop an addon outside the repo
last-verified: 2026-12-01
applies-to:
  - scripts/lib/root-flag.ts
  - scripts/ui/lib/external-root.ts
  - scripts/typecheck-external.ts
  - scripts/addon-gate.ts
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
- **Typecheck** (`npm run typecheck:root -- --root <dir>`): tsgo over
  `<root>/src` with a throwaway tsconfig that EXTENDS the addon's own
  `tsconfig.json` and resolves modules from the addon's own `node_modules`; when
  the addon has no tsconfig it falls back to this repo's `tsconfig.base.json`.
  The repo's stricter flags (`noUncheckedIndexedAccess`, `noUnused*`) therefore
  apply only if the addon sets them. It prints errors only. The addon gate does
  NOT run it: it needs the addon's dependencies installed and takes minutes, so
  it stays a separate command the author runs. A formatter run on an addon with
  no shared config reformats whole files: pass the repo config as above.

## Shots against a live hub

`npm run ui:shots -- --hub <url> ...` shoots an addon page on a running dev
hub (planning#842 phase 2); see `docs/ui/admin-patterns.md`. Shots are
read-only: they open dialogs and cancel, they never save.

## The gate: `npm run addon:gate -- --root <dir> [--hub <url>] [--json]`

One command, one line per check (pass, `FAIL` with `file:line`, or skip with
the reason); exit 1 on any FAIL. Order:

1. **Links**: nothing under this checkout's `packages/` may resolve into the
   root (a symlinked addon is built and typechecked as if it were in-repo).
2. **Manifest**: the `dominevo` key (not the legacy one) and
   `dominevo.requires` declared.
3. **Secrets**: undeclared credential fields, raw secret reads, client
   secrets (the in-repo guards' own functions).
4. **Source**: no `as any` / `as never` / `as unknown as`, no `console.*`, no
   device log line without `tags: { deviceId }` (conservative: only a logger
   call spelling `deviceId`), no value import of `BaseAddon` or a capability
   definition from the `@dominevo/types` barrel (use `@dominevo/types/addon`).
5. **ui:check** on `src` (includes the `icon-only-name` rule: an icon-only
   button or trigger needs `aria-label` or `title`), **format** (biome with
   this repo's config), **i18n parity**, **changelog** (`[Unreleased]` needs
   an entry once `src` changed since the last tag), **dist footprint**.
6. **`requires.server`**, derived (below).
7. **`--hub`**: the running server version of the hub, read through the
   `dominevo login` session (never a token on argv or in the environment),
   must satisfy `requires.server`. No session: the check says so; the gate
   never logs in.

The same gate is the `addon_gate` MCP tool of `@dominevo/mcp-develop`; it
shells out to the script of the server checkout used as workspace.

### The `requires.server` rule

The lowest honest `requires.server` is the first stable `@dominevo/server`
release whose pinned framework packages (`@dominevo/types`,
`@dominevo/ui-library`, `@dominevo/addon-admin-ui`) reach every floor the addon
declares. A package's floor is its peer range when that names a version (a
`*` peer names none), else its `dependencies` range, else `devDependencies`
(a devDependency is a build-time version, so it never outranks a peer); the
higher of that and the floor in `requires.addons` wins. A floor no published
server ships is a FAIL (it cannot be verified), a prerelease floor stays a
prerelease, and a `@dominevo` range with no full `X.Y.Z` (`^0.1`) is named in
the output, never dropped. The registry read has a 60 s timeout; a timeout is a
FAIL.
It is read from the registry, one `npm view`. Why: an agent once lowered
`requires.server` to `>=0.1.11` because the dev hub ran ui-library 0.1.11, a
UI-library version read as a server version, while the first server pinning
that ui-library is 0.1.25. A hub's component version is never a server version.

