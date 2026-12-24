---
name: dominevo-capability
description: Add or change a Dominevo capability (`*.cap.ts`) end to end — decide whether one is needed at all, pick its cardinality (singleton, collection, device-native, wrapper, internal, node-hosted), codegen and the two hand-edits it cannot do, registerProvider and the manifest, provider selection through bindings, CAP_INPUT_DEFAULTS, a capability-driven UI, typed routing errors, and what must be published for it to reach a running hub. Use for "new cap", "add a method", "add a field to a cap", "two addons implement the same cap", "No procedure found on path", "provider not available".
---

# Capability (repository overlay)

The canonical PUBLIC text of this skill is `packages/develop/skills/dominevo-capability.md` (shipped with `@dominevo/develop`; `dominevo develop skill dominevo-capability`). **Read it first** — it holds the procedure, the traps and the done-gate, and this file does not repeat it. Below is only what is true of THIS repository. `scripts/check-skill-pack-sync.ts` keeps the two from drifting.

## Repo notes

- **A `notification-answers` provider** (an addon that raises a notification with an `ask`) starts `deliver` with `if (!isNotificationAnswersCaller(input)) throw …` (`@dominevo/types`): the routing path does not check who calls. It deduplicates on `answerId`: the same answer can arrive twice, at once, and answers in any order (D1237).

- The shipping chain after a cap change (publish `@dominevo/server/system` + `@dominevo/server`, `applyServerUpdate`, restarts) is `dominevo-server-change`; CI mechanics are `dominevo-publish-ci`.
- The pre-commit hook runs `check-method-tiers` and `check-export-coverage` when a `*.cap.ts` is staged.
- Router specs live in `server/backend/src/__tests__/cap-routers/`; the inventory regenerates into `docs/reference/capabilities.md` and `docs/reference/api.md`.
- **Words an operator reads (D1112).** Write the English only: the label, description and trigger text on the cap (and in a `vocabulary` table). Never a pair, `t(en, it)` or `{ en, it }`. The Italian is catalog data: run `npm run codegen` (it writes `packages/types/i18n/caps/en.json` and carries a translation forward when only the key moved), write the missing Italian in `caps/it.json`, then `npx tsx scripts/check-catalogs.ts` (strict parity: a missing, stale or orphan Italian entry is refused) and `npx tsx scripts/check-cap-vocabulary.ts`. A key is public API once shipped: add, never repurpose.
