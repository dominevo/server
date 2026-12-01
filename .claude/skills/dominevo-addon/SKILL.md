---
name: dominevo-addon
description: Create or change a Dominevo addon (plugin) — a device provider, notifier, storage or log destination, pipeline stage, exporter, a builtin, or any new `dominevo.addons[]` manifest entry. Covers the silent wiring misses (vite entries, `super({})`), forked vs in-process behaviour, the two per-device settings stores, custom actions, device-page widgets, `dominevo deploy` and its traps (installs, may not respawn, ships what is built), and how to prove the new code is the code running. Use for "new addon", "add a provider", "my addon change has no effect", "the addon is running but nothing happens".
---

# Addon (repository overlay)

The canonical PUBLIC text of this skill is `packages/develop/skills/dominevo-addon.md` (shipped with `@dominevo/develop`; `dominevo develop skill dominevo-addon`). **Read it first** — it holds the procedure, the traps and the done-gate, and this file does not repeat it. Below is only what is true of THIS repository. `scripts/check-skill-pack-sync.ts` keeps the two from drifting.

## Repo workflow

**An addon in its own repo is never linked or symlinked into this checkout** (npm workspaces pick it up and break `ship`): use `--root <dir>` on `ui:check`, `i18n:*`, `changelog:add`, the footprint guard and `typecheck:root` — `docs/architecture/addon-outside-the-repo.md`.

1. Decide where it lives and write it (pack §1–§2) — a UI surface also loads
   `dominevo-ui`; a new or changed `*.cap.ts` is the `dominevo-capability`
   skill first; a credential field is `dominevo-secrets`.
2. Wire the four places and choose the opt-in (pack §3–§4).
3. Verify locally, then document (pack §5–§6) — including the changelog line:
   `npm run changelog:add -- <package> "<operator-facing line>"`; a publish of a
   changed package without one is refused.
4. Deploy and PROVE the new code runs (pack §7) — "running" in a list is not proof.
   Then the crash check on EVERY node the addon reaches (`dominevo-server-change`
   §4 "Crash check after start"): runner boot check N/N, agent `docker logs` free of
   `Init failed` / `Process exited`, caps in `perNode`. An init failure in one addon
   kills every addon of its `execution.group`.
5. Paste the repo done-gate below.

## Repo done-gate — paste it before "done"

```
ADDON DONE — <addonId>
placement:  <builtin | packages/addon-…>, manifest entries: <ids>
wiring:     manifest + vite entries + index re-export (+ system index for a builtin); npx tsx scripts/check-addon-entries.ts — <ok>
checks:     npm run typecheck:pkg -- <pkg> — <ok>; npm run test:related -- <files> — <result>; build emitted <dist path>
deployed:   <hub | node ids> — fresh runner: <pid / boot line>; caps registered: <listCapabilities result>
crashes:    <per node: boot check N/N, docker logs clean, perNode caps>
proved:     <the call / log line / behaviour observed on the node>
docs:       dominevo-docs gate — <files | none needed: reason>
```

## Repo notes — language

Addon text is English in code and in the manifest (`name`, `description`) and translated through the addon's catalogs (`i18n/<lang>.json`, manifest keys `manifest.<id>.name`); the framework dictionaries (state words, device nouns, event kinds, remote palette) live in the `vocab` catalog of `@dominevo/types`. Never write a bilingual pair (`t(en, it)`, `{ en, it }`, an `(en, it)` signature): `check-no-inline-l10n` and `check-locale-registry` refuse it with an empty baseline. Add the key with `npm run i18n:set -- <key> "<en>" "<it>"`, then `npx tsx scripts/check-catalogs.ts`.
