---
id: D1267
title: The hub checks what another node says about itself against its own manifests
status: accepted
date: 2026-12-26
supersedes:
applies-to:
  - server/backend/src/core/moleculer/agent-caller-stamp.ts
  - server/backend/src/core/moleculer/agent-declaration.ts
  - server/backend/src/core/moleculer/agent-provider-refusal.ts
  - server/backend/src/core/moleculer/hub-addon-service.ts
  - packages/system/src/builtins/sqlite-storage/reserved-collections.ts
  - packages/system/src/builtins/sqlite-storage/sql-text.ts
  - packages/system/src/builtins/sqlite-storage/store-input.ts
  - packages/system/src/kernel/refusal-log.ts
  - packages/system/src/kernel/transport/acting-addon.ts
  - server/backend/src/api/trpc/forward-refused-paths.ts
  - packages/node-root/src/requested-version.ts
  - server/backend/src/api/trpc/forward-observations.ts
---

## Context

`records` and the keychain decide who owns a row or a secret by the caller stamp. The hub believed an
agent's stamp when the addon was in the list the same agent had registered, so an agent could register
any addon id and then speak for it. The registration was also taken whole: an agent became a provider
of whatever it declared, a sign-in capability or one the hub owns included, and the first provider of
a singleton is the one that answers. And the settings store served the tables of the engine itself to
any caller, records included, and trusted the shape of its input when it wrote SQL text.

## Decision

For a node that is not the hub or one of its runners, a claim counts only when the hub's own
knowledge agrees with it.

1. A stamp is believed only when the hub's manifests let an agent run that addon and the node
   registered it. A group id is believed only when that holds for every addon of the group. `system`,
   the `addon:` spelling and an id the hub has no manifest for are refused.
2. A capability is registered for such a node only when a manifest the hub allows on agents gives it
   to that addon (`screenAgentProviders`). The capabilities of a device are in no manifest: those are
   accepted from any addon placed on agents. The sign-in capabilities of D1266, `login-method`, the
   capabilities the hub owns (`HUB_OWNED_CAP_NAMES`), `device-manager` and `sharing` are never
   registered. The one exception is the agent's own `server-management`, which answers only a call
   that names that node.
3. Between a provider of the hub and one of another node, the hub's answers for the cluster, whichever
   registered first. An operator's choice still wins.
4. The settings store refuses the names of the engine's tables (`records`, `_record_*`,
   `_collection_declarations`, `_migrations`, `vec_*`, `sqlite_*`, in any case or quoting) for every
   caller and operation. An addon's migration plan may not edit them either.
5. The settings store and the vector store parse every input with the capability's schema. Below that
   door, a value that becomes SQL text and not a bound parameter is accepted only as a scalar of the
   expected type (`sql-text.ts`), in the records engine too.
6. A secret belongs to an addon, never to the runner it shares with others. The keychain is one of
   `ADDON_KEYED_CAPS`: a grouped addon calls it as itself, and a group id owns nothing.
7. `$hub.getAddonConfig` answers another node only for an addon it may speak for, and
   `$hub.getSettings` not at all.
8. Where a provider reads a missing stamp as the operator (`device-manager.persistConfig`,
   `integrations.adoptInstanceRows`), a call from another node without a believed stamp is refused. The
   `settings.*` and `custom.*` actions of an addon in the hub process reach the addon past its
   capabilities, `persistConfig` included, so they are refused to another node by name. The hub calls
   them on the agents, never the other way.
9. A registration is parsed with a schema before it is kept (`agent-declaration.ts`). A malformed one
   is refused whole; what the node declared before it stays in force until the node declares again or
   goes. A field the hub does not know is dropped, not refused.

What the hub knows is every manifest it has read, also of an addon whose code did not load on the hub.
Until it has read them, a stamped call waits and a registration is kept; when they change, what each
node declared is judged again. That pass runs during boot: a node it fails for is logged, and stops
neither the other nodes nor the hub.

A refusal has a typed reason and a bounded warning. A refused stamp is dropped, and a registration
with refused capabilities is acknowledged, so the node does not try again. Only a malformed
registration is answered with an error (`NODE_DECLARATION_INVALID`), which an agent of ours never
sends, and nothing of it is kept. Since 2026-12-26 an agent that gets that answer waits for its next
trigger instead of repeating it (planning#1559); an older agent still repeats it.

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
- A capability that only a newer version of the addon on the agent has is not registered until the hub
  has that version's manifest.
- A node can still say that an addon it may run drives a device that is on another node.
- What `$hub-cap-fwd` carries is the subject of the amendment below.
- The `records` provider does not parse its input with the schema: the bounds there are tighter than
  what callers send today. Its planner makes the same checks where it writes SQL text.

## Enforcement

`server/backend/src/__tests__/agent-trust.spec.ts` forges each claim from a certified node over the
real `MoleculerService`, and checks that every addon the repository places on agents still speaks for
itself and that every capability their manifests give them there still registers. It fails when a sign-in capability appears in a manifest an agent can run, and when another
group mixes hub-only addons with the rest. `reserved-collections.spec.ts` runs the settings store,
`sql-text-inputs.spec.ts` gives each door and each engine the values it must refuse,
and `grouped-addon-secrets.spec.ts` reads back a value stored under the old stamp. The specs of the
media library and of the analytics stores that run over real SQLite call it through the door
(`door-over-backend.ts`), so an input the hub would refuse fails there first.

## Amendment (2026-12-26): what the forward carries of the hub's own routers (planning#1559)

1. A call the hub passes on keeps the node it came from. The `forward` handler states it from the
   transport's sender; `$core-caps` reads it only when the immediate caller is the hub, runs the call
   as `node:<id>` and counts it for that node.
2. The forward refuses another node `logs`, `addonSettingsRaw`, the two other reads of the log store
   (`system.readLogs`, `addons.getLogs`) and the methods that install, update, restart or deploy which
   `FORWARD_REFUSED_PATHS` names. `addons.restartAddon` is carried for the calling addon only.
   `$hub.getRecentEvents` is refused to every other node.
3. `addons.updatePackage` and `serverManagement.applyServerUpdate` are carried for the update buttons
   of a notification only: the caller is `pipeline-analytics`, believed, and it names what to update
   and where. A version is chosen at the hub.
4. Whoever asks, both providers take as a version one published version or the name of a dist-tag
   (`requested-version.ts`), and refuse anything else before it is read.

The remaining paths are reviewed in a later step.
