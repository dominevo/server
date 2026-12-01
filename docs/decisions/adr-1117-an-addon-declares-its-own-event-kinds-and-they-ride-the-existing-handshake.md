---
id: D1117
title: An addon declares its own event kinds, and they ride the existing registerNode handshake
status: accepted
date: 2026-12-01
supersedes:
applies-to:
  - packages/types/src/events/addon-event-kinds.ts
  - packages/system/src/kernel/addon-event-gate.ts
  - packages/addon-post-analysis/src/notification-center/event-intake.ts
---

## Context

Every operator-visible event kind was a hand-edited `EventCategory` plus a
`SystemEventKind` plus a template table. An addon that wanted to tell the operator
"cooling off" needed a kernel change, a types publish and a new notification
family. A second registry (a push on a new topic, a pull cache) was the obvious
shortcut and is exactly what D3 forbids.

## Decision

An addon declares kinds through `defineAddonEvents` (`@dominevo/types`) on its
`eventKinds` and emits them with `emitAddonEvent`. Everything is ONE category,
`addon.event`, carrying `{ kind, payload, label, noise }`; the qualified id is
`<addonId>/<kind>`. The declaration rides the existing `registerNode` frame (UDS
register frame, agent handshake) like `customActions`; `HubNodeRegistry` is the
only authority and `nodes.listAddonEventKinds` the only read. The emitting
process's guarded bus (`guardAddonEvents`) refuses an undeclared kind or a payload
off the declared schema, stamps the source, and logs each refusal once. The
Notification Center turns an event into an `addon-event` system event only for a
kind the registry declares NOW (an in-memory mirror refreshed off the event path,
D49); a rule names qualified ids in `addonEventKinds`, and the payload is frozen
into `{{payload_<key>}}` at emit time. A payload key naming a secret is refused.

## Consequences

An addon event is telemetry and may be dropped (D8, D11): state that must not be
lost uses RPC. A kind is public once shipped (add, never repurpose). Kinds of
hub-main in-process addons are not covered; only runner and agent children carry
them. A rule on a kind no addon declares any more matches nothing and says so.

## Enforcement

`addon-event-emit.spec.ts` (gate), `addon-event-rule.spec.ts` (intake, engine,
template), `agent-child-manifest-event-kinds.spec.ts` (handshake),
`check-nc-system-filter-scope.ts` (family scope), and
`scripts/check-addon-event-payload-secrets.ts` (no secret payload key).
