---
id: D1267
title: The hub checks what another node says about itself against its own manifests
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/core/moleculer/agent-caller-stamp.ts
  - server/backend/src/core/moleculer/agent-provider-refusal.ts
  - packages/system/src/builtins/sqlite-storage/reserved-collections.ts
  - packages/system/src/kernel/refusal-log.ts
  - packages/system/src/kernel/transport/acting-addon.ts
---

## Context

`records` and the keychain decide who owns a row or a secret by the caller stamp. The hub believed an
agent's stamp when the addon was in the list the same agent had registered, so an agent could register
any addon id and then speak for it. The registration was also taken whole: an agent that declared
`user-passkeys` or `login-method` became a provider the hub asks about a sign-in. And the settings
store let a caller name the tables of the engine itself, records included, where no owner is checked.

## Decision

For a node that is not the hub or one of its runners, a claim counts only when the hub's own
knowledge agrees with it.

1. A stamp is believed only when the hub's manifests let an agent run that addon and the node
   registered it. A group id is believed only when that holds for every addon of the group. `system`,
   the `addon:` spelling and an id the hub has no manifest for are refused.
2. The sign-in capabilities of D1266 and `login-method` are left out of what such a node registers.
3. The settings store refuses the names of the engine's tables (`records`, `_record_*`,
   `_collection_declarations`, `_migrations`, `vec_*`, `sqlite_*`, in any case or quoting) for every caller and operation.
4. A secret belongs to an addon, never to the runner it shares with others. The keychain is one of
   `ADDON_KEYED_CAPS`: a grouped addon calls it as itself, and a group id owns nothing.
5. `$hub.getAddonConfig` answers another node only for an addon it may speak for, and
   `$hub.getSettings` not at all.

A refusal has a typed reason and a bounded warning, and never makes the node try again: the stamp is
dropped, the registration is acknowledged.

## Consequences

- `agent-ui` is a constant (`AGENT_BOOTSTRAP_ADDON`): the hub never installs it, so no manifest on the
  hub names it. Any other addon the hub has no manifest for is refused, for example one that only a
  newer version of a package on the agent contains.
- An addon no longer reads the secrets of the others in its runner, on the hub either.
- No stored secret moves. The ref and the `owner` of a value have always named the addon, also while
  the call was stamped with the group id; only `updatedBy` and the audit named the group.
- An agent still on the previous version calls the keychain with the group id, so its grouped addons
  read their secrets as "stored, unavailable" until that agent is updated. Agents are updated
  together with the hub, so this is accepted.
- An agent can still speak for any addon that may run on agents, installed there or not, once it
  registers it. The hub does not yet compare with what it deployed.
- `$hub-cap-fwd` still carries every capability not refused by name.

## Enforcement

`server/backend/src/__tests__/agent-trust.spec.ts` forges each claim from a certified node over the
real `MoleculerService`, and checks that every addon the repository places on agents still speaks for
itself. It fails when a sign-in capability appears in a manifest an agent can run, and when another
group mixes hub-only addons with the rest. `reserved-collections.spec.ts` runs the settings store,
and `grouped-addon-secrets.spec.ts` reads back a value stored under the old stamp.
